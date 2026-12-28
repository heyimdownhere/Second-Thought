"use strict";

/*
 * Second Thought: background (event page). Firefox may unload it at any time,
 * so state lives in storage, not in globals. Shared helpers and the settings'
 * defaults are in options/shared.js.
 *
 * storage.local:   the settings (DEFAULTS),
 *                  stats ({ day, dayVisits, dayMs, dayBack,
 *                           month, monthVisits, monthMs, monthBack,
 *                           allVisits, allMs,
 *                           recent: [[start, end], ...] }),
 *                  "active:<site>" (last time a visible tab was on <site>)
 * storage.session: "allow:<tabId>"    (the site this tab already got past)
 *                  "restored:<tabId>" (tab was already open on <site> when
 *                                      Firefox started)
 *                  "scanned"          (startup scan done for this session)
 *
 * Private windows: nothing from a private tab is ever written to
 * storage.local (Mozilla policy). Their passes live only in storage.session,
 * which is in memory, and go when the tab closes.
 */

/* ---------- helpers ---------- */

const plainHost = (host) => String(host || "").toLowerCase().replace(/\.$/, "");

// The most specific listed site that `host` belongs to, or null.
function siteForHost(host, sites) {
  host = plainHost(host);
  const matches = sites.filter((site) => host === site || host.endsWith("." + site));
  return matches.sort((a, b) => b.length - a.length)[0] || null;
}

function siteForUrl(url, sites) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? siteForHost(u.hostname, sites) : null;
  } catch {
    return null;
  }
}

const allowKey = (tabId) => `allow:${tabId}`;
const restoredKey = (tabId) => `restored:${tabId}`;

async function getSites() {
  const { sites } = await browser.storage.local.get({ sites: [] });
  return Array.isArray(sites) ? sites : [];
}

/* ---------- content script registration ---------- */

// Syncs are queued so overlapping events (e.g. storage + permission changes)
// don't race each other. Losing the queue is harmless.
let syncQueue = Promise.resolve();
function syncRegistrations() {
  syncQueue = syncQueue.then(doSync).catch((e) => console.error("Second Thought: sync failed", e));
  return syncQueue;
}

async function doSync() {
  const wanted = new Map(); // id -> match pattern
  for (const site of await grantedSites(await getSites())) {
    wanted.set(SCRIPT_PREFIX + site, patternFor(site));
  }

  const existing = (await browser.scripting.getRegisteredContentScripts())
    .filter((s) => s.id.startsWith(SCRIPT_PREFIX));
  const isCurrent = (s) => wanted.get(s.id) === (s.matches || [])[0];

  const stale = existing.filter((s) => !isCurrent(s)).map((s) => s.id);
  if (stale.length) await browser.scripting.unregisterContentScripts({ ids: stale });

  for (const s of existing.filter(isCurrent)) wanted.delete(s.id);
  if (!wanted.size) return;
  await browser.scripting.registerContentScripts(
    [...wanted].map(([id, pattern]) => ({
      id,
      matches: [pattern],
      js: ["content/pause.js"],
      runAt: "document_start",
      allFrames: false,
      persistAcrossSessions: true,
    }))
  );
}

/* ---------- tabs Firefox reopens at startup ---------- */

// storage.session is empty whenever Firefox (or the add-on) starts. The first
// time this page runs in a session, it marks the tabs already open on a listed
// site. With "Also ask after Firefox restarts" off, their first load skips the
// pause.
async function scanOpenTabs() {
  const { scanned } = await browser.storage.session.get("scanned");
  if (scanned) return;
  const [sites, tabs] = await Promise.all([getSites(), browser.tabs.query({})]);
  const marks = { scanned: true };
  for (const tab of tabs) {
    const site = !tab.incognito && siteForUrl(tab.url, sites);
    if (site) marks[restoredKey(tab.id)] = site;
  }
  await browser.storage.session.set(marks);
}

// Started as soon as this page loads; handlers wait for it.
const sessionReady = scanOpenTabs().catch((e) => console.error("Second Thought: scan failed", e));

/* ---------- usage stats ---------- */

// Totals across all listed sites, for today and this month (local time).
// A visit is a tap on Continue ("Nope" doesn't count); time is on-screen
// time after getting in; "back" is a tap on Nope. allVisits/allMs never
// reset: they give the average visit length behind "time saved".

// The parts of [start, end] that none of the `counted` stretches cover.
function notCounted(counted, start, end) {
  const parts = [];
  for (const [from, to] of counted) {
    if (to <= start || from >= end) continue;
    if (from > start) parts.push([start, from]);
    start = Math.max(start, to);
  }
  if (start < end) parts.push([start, end]);
  return parts;
}

// Sorted, with touching or overlapping stretches joined.
function joined(stretches) {
  const out = [];
  for (const [from, to] of [...stretches].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

// Stretches of time counted in the last two minutes are kept in `recent`:
// two windows showing listed sites side by side report the same minute, and
// it should count once. Reports are at most 45 s long, so that's enough.
const RECENT_MS = 120_000;

// Updates are queued so concurrent reports from several tabs don't
// overwrite each other. `span` is a [start, end] stretch of on-screen time.
// `alsoSet` is written in the same storage call.
let statsQueue = Promise.resolve();
function addStats(visits, span, back = 0, alsoSet = {}) {
  statsQueue = statsQueue
    .then(async () => {
      const { stats } = await browser.storage.local.get("stats");
      const now = new Date();
      const s = { ...(stats || {}) };
      // Stats saved before 1.2.0 have no all-time totals: start them from
      // this month's, the best data there is.
      if (s.allVisits === undefined) {
        const thisMonth = s.month === monthKey(now);
        s.allVisits = thisMonth ? s.monthVisits || 0 : 0;
        s.allMs = thisMonth ? s.monthMs || 0 : 0;
      }
      if (s.day !== dayKey(now)) Object.assign(s, { day: dayKey(now), dayVisits: 0, dayMs: 0, dayBack: 0 });
      if (s.month !== monthKey(now)) {
        Object.assign(s, { month: monthKey(now), monthVisits: 0, monthMs: 0, monthBack: 0 });
      }
      if (span) {
        // A stretch that ends later than now is from before the clock was set back.
        const recent = (Array.isArray(s.recent) ? s.recent : [])
          .filter(([, to]) => to > now - RECENT_MS && to <= now);
        const fresh = notCounted(recent, ...span);
        // Only what's after midnight belongs to today (and to this month).
        const since = (t) => fresh.reduce((sum, [from, to]) => sum + Math.max(0, to - Math.max(from, t)), 0);
        const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
        s.dayMs = (s.dayMs || 0) + since(+new Date(y, m, d));
        s.monthMs = (s.monthMs || 0) + since(+new Date(y, m, 1));
        s.allMs = (s.allMs || 0) + since(0);
        s.recent = joined([...recent, ...fresh]);
      }
      s.dayVisits = (s.dayVisits || 0) + visits;
      s.monthVisits = (s.monthVisits || 0) + visits;
      s.allVisits += visits;
      s.dayBack = (s.dayBack || 0) + back;
      s.monthBack = (s.monthBack || 0) + back;
      await browser.storage.local.set({ ...alsoSet, stats: s });
    })
    .catch((e) => console.error("Second Thought: stats update failed", e));
  return statsQueue;
}

/* ---------- visit logic ---------- */

// "www.reddit.com" -> ["www.reddit.com", "reddit.com", "com"]: every site
// this host could belong to, so their keys can be read before the site list.
function hostSuffixes(host) {
  const parts = plainHost(host).split(".");
  return parts.map((_, i) => parts.slice(i).join("."));
}

// reason: "return" when the tab became visible again, otherwise a page load.
async function handleCheck(host, tabId, reason, priv) {
  await sessionReady;
  // One read per storage area: settings, usage and the "last active" time
  // of every site the host could be on; this tab's pass and reopened mark.
  const actives = Object.fromEntries(hostSuffixes(host).map((x) => [activeKey(x), 0]));
  const [s, tabMarks] = await Promise.all([
    browser.storage.local.get({ ...DEFAULTS, stats: null, ...actives }),
    tabId == null ? {} : browser.storage.session.get([allowKey(tabId), restoredKey(tabId)]),
  ]);
  const site = siteForHost(host, Array.isArray(s.sites) ? s.sites : []);
  if (!site) return { prompt: false };

  const awayTooLong = () => Date.now() - (s[activeKey(site)] || 0) > s.awayMinutes * 60_000;

  let prompt = true;
  if (reason === "return") {
    prompt = s.askOnReturn && (s.mode !== "away" || awayTooLong());
  } else {
    // The site a reopened tab was on. The mark works once.
    const restored = tabMarks[restoredKey(tabId)];
    if (restored) await browser.storage.session.remove(restoredKey(tabId));

    if (restored === site && !s.askOnRestore) {
      prompt = false;
      await browser.storage.session.set({ [allowKey(tabId)]: site });
      if (!priv) await browser.storage.local.set({ [activeKey(site)]: Date.now() });
    } else if (s.mode === "away") {
      prompt = awayTooLong();
    } else {
      prompt = tabMarks[allowKey(tabId)] !== site;
    }
  }

  return {
    prompt,
    site,
    usage: prompt && s.showStatsOnPause ? usageNow(s.stats) : null,
    askOnReturn: !!s.askOnReturn,
    theme: ["light", "dark"].includes(s.theme) ? s.theme : DEFAULTS.theme,
    size: ["small", "medium", "large", "xl"].includes(s.size) ? s.size : DEFAULTS.size,
    seconds: s.seconds,
    message: String(s.message || "").trim() || DEFAULTS.message,
  };
}

async function handleContinue(site, tabId, priv) {
  const sites = await getSites();
  if (!sites.includes(site)) return;
  const writes = [];
  // Private tabs: nothing is written to storage.local (no stats either).
  if (!priv) writes.push(addStats(1, null, 0, { [activeKey(site)]: Date.now() }));
  if (tabId != null) writes.push(browser.storage.session.set({ [allowKey(tabId)]: site }));
  await Promise.all(writes);
}

async function markActive(site, ms, at, priv) {
  if (priv) return;
  if ((await getSites()).includes(site)) {
    // Time on screen and "last active" go out in one write.
    const active = { [activeKey(site)]: Date.now() };
    const slice = Number(ms);
    if (slice > 0 && slice <= 60_000) {
      const now = Date.now();
      const end = at <= now && now - at < 60_000 ? at : now;
      await addStats(0, [end - slice, end], 0, active);
    }
    else await browser.storage.local.set(active);
  }
}

async function handleNope(tabId, close, priv) {
  if (!priv) {
    const { turnedBack } = await browser.storage.local.get({ turnedBack: 0 });
    await Promise.all([
      browser.storage.local.set({ turnedBack: (Number(turnedBack) || 0) + 1 }),
      addStats(0, null, 1),
    ]);
  }
  if (close) await closeTab(tabId);
}

async function closeTab(tabId) {
  if (tabId != null) await browser.tabs.remove(tabId).catch(() => {}); // already gone
}

/* ---------- event handlers ---------- */

// Adds a listener without ever throwing. Firefox for Android rejects some
// arguments (e.g. tabs.onUpdated's filter) and may lack some events, and an
// uncaught throw here would skip every listener after it: that's how 1.0.2 and
// 1.0.3 broke on Android. So: try with the extra arguments, then without, then
// log and carry on.
function listen(event, name, fn, ...extra) {
  let error;
  for (const args of extra.length ? [extra, []] : [[]]) {
    try {
      event.addListener(fn, ...args);
      return;
    } catch (e) {
      error = e;
    }
  }
  console.warn(`Second Thought: ${name} unavailable`, error);
}

listen(browser.runtime.onMessage, "runtime.onMessage", (msg, sender) => {
  const tabId = sender.tab?.id;
  const priv = !!sender.tab?.incognito;
  switch (msg?.type) {
    case "check":
      return handleCheck(msg.host, tabId, msg.reason, priv);
    case "continue":
      return handleContinue(msg.site, tabId, priv);
    case "active":
      return markActive(msg.site, msg.ms, msg.at, priv);
    case "nope":
      return handleNope(tabId, msg.close, priv);
    case "close":
      return closeTab(tabId);
    case "sync":
      // From the settings page right after a site is granted, in case the
      // permission event doesn't arrive (Android).
      return syncRegistrations();
  }
  return undefined;
});

// A tab that leaves the site loses its pass and its "reopened" mark.
//
// No "tabs" permission: Firefox only reveals a tab's URL when it's on one of
// the user's granted sites, so a missing URL means the tab is somewhere else.
// "status" is in the filter because it fires on every page load even when the
// URL is hidden.
async function onTabUpdated(tabId, changeInfo, tab) {
  const url = changeInfo.url || tab?.url;
  if (url === "about:blank") return;
  // A hidden URL can also be a brief placeholder while a page loads, so
  // only trust it once the page has finished loading.
  if (!url && changeInfo.status !== "complete") return;
  await sessionReady;
  const passes = Object.entries(await browser.storage.session.get([allowKey(tabId), restoredKey(tabId)]));
  if (!passes.length) return;
  const site = url ? siteForUrl(url, await getSites()) : null;
  const stale = passes.filter(([, passSite]) => passSite !== site).map(([key]) => key);
  if (stale.length) await browser.storage.session.remove(stale);
}

listen(browser.tabs.onUpdated, "tabs.onUpdated", onTabUpdated, { properties: ["url", "status"] });

listen(browser.tabs.onRemoved, "tabs.onRemoved", (tabId) => {
  browser.storage.session.remove([allowKey(tabId), restoredKey(tabId)]);
});

listen(browser.storage.onChanged, "storage.onChanged", (changes, area) => {
  if (area === "local" && changes.sites) syncRegistrations();
});

listen(browser.permissions.onAdded, "permissions.onAdded", () => syncRegistrations());
listen(browser.permissions.onRemoved, "permissions.onRemoved", () => syncRegistrations());
listen(browser.runtime.onStartup, "runtime.onStartup", () => syncRegistrations());

listen(browser.runtime.onInstalled, "runtime.onInstalled", (details) => {
  syncRegistrations();
  if (details.reason === "install") browser.runtime.openOptionsPage();
});

// Re-check registrations on every wake-up, so a missed event can't leave a
// granted site without its pause screen. It does nothing if all is in order.
syncRegistrations();
