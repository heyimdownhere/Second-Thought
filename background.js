"use strict";

/*
 * Second Thought: background (event page).
 *
 * Everything is read from storage when it's needed. Nothing important lives
 * in globals, because Firefox may unload this page at any time.
 *
 * storage.local:   sites, seconds, message, mode, awayMinutes, turnedBack,
 *                  stats ({ day, dayVisits, dayMs, dayBack,
 *                           month, monthVisits, monthMs, monthBack,
 *                           allVisits, allMs,
 *                           recent: [[start, end], ...] }),
 *                  "active:<site>" (last time a visible tab was on <site>)
 * Private windows: nothing from a private tab is ever written to
 * storage.local (Mozilla policy: private browsing data must not be stored).
 * Their per-tab passes live only in storage.session, which is in memory
 * and is removed when the tab closes.
 *
 * storage.session: "allow:<tabId>"    (the site this tab already got past)
 *                  "restored:<tabId>" (tab was already open on <site> when
 *                                      Firefox started)
 *                  "scanned"          (startup scan done for this session)
 */

const DEFAULTS = {
  sites: [],
  seconds: 10,
  message: "Is this really needed?",
  mode: "every", // "every" | "away"
  awayMinutes: 15,
  askOnRestore: true, // ask in tabs Firefox reopens at startup
  askOnReturn: false, // ask again when switching back to an open tab
  showStatsOnPause: false, // show today/month usage on the pause screen
  theme: "auto", // pause screen + settings: "auto" | "light" | "dark"
  size: "large", // pause screen size: "small" | "medium" | "large" | "xl"
  turnedBack: 0,
};

const SCRIPT_PREFIX = "site:";

/* ---------- helpers ---------- */

function patternFor(site) {
  // "*.reddit.com" matches reddit.com itself and every subdomain.
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(site) ? `*://${site}/*` : `*://*.${site}/*`;
}

function siteForHost(host, sites) {
  host = String(host || "").toLowerCase().replace(/\.$/, "");
  let best = null;
  for (const site of sites) {
    if ((host === site || host.endsWith("." + site)) && (!best || site.length > best.length)) {
      best = site;
    }
  }
  return best;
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
const activeKey = (site) => `active:${site}`;

async function getSettings() {
  const s = await browser.storage.local.get(DEFAULTS);
  if (!Array.isArray(s.sites)) s.sites = [];
  return s;
}

/* ---------- content script registration ---------- */

// Serialize syncs so overlapping events (e.g. storage + permission changes)
// don't race each other. This is just a queue; losing it is harmless.
let syncQueue = Promise.resolve();
function syncRegistrations() {
  syncQueue = syncQueue.then(doSync).catch((e) => console.error("Second Thought: sync failed", e));
  return syncQueue;
}

// Which of `sites` have their host permission. One permissions.getAll()
// answers for the usual case; a site whose exact pattern isn't listed there
// (Firefox listing it another way, or a broader grant) is asked about on its
// own, all at once.
async function grantedSites(sites) {
  let origins = new Set();
  try {
    origins = new Set((await browser.permissions.getAll()).origins || []);
  } catch {
    // getAll unavailable: every site is checked on its own below.
  }
  const unsure = sites.filter((site) => !origins.has(patternFor(site)));
  const results = await Promise.all(
    unsure.map((site) => browser.permissions.contains({ origins: [patternFor(site)] }))
  );
  const extra = new Set(unsure.filter((_, i) => results[i]));
  return sites.filter((site) => origins.has(patternFor(site)) || extra.has(site));
}

async function doSync() {
  const { sites } = await getSettings();

  const wanted = new Map(); // id -> match pattern
  for (const site of await grantedSites(sites)) {
    wanted.set(SCRIPT_PREFIX + site, patternFor(site));
  }

  const existing = (await browser.scripting.getRegisteredContentScripts())
    .filter((s) => s.id.startsWith(SCRIPT_PREFIX));

  const stale = existing
    .filter((s) => wanted.get(s.id) !== (s.matches || [])[0])
    .map((s) => s.id);
  if (stale.length) {
    await browser.scripting.unregisterContentScripts({ ids: stale });
  }

  const kept = new Set(existing.map((s) => s.id).filter((id) => !stale.includes(id)));
  const toAdd = [...wanted]
    .filter(([id]) => !kept.has(id))
    .map(([id, pattern]) => ({
      id,
      matches: [pattern],
      js: ["content/pause.js"],
      runAt: "document_start",
      allFrames: false,
      persistAcrossSessions: true,
    }));
  if (toAdd.length) {
    await browser.scripting.registerContentScripts(toAdd);
  }
}

/* ---------- tabs Firefox reopens at startup ---------- */

// storage.session is empty whenever Firefox (or the add-on) starts. The first
// time this page runs in a session, remember which tabs are already open on
// a listed site. If "Ask in tabs Firefox reopens" is off, their first load
// skips the pause.
async function scanOpenTabs() {
  const { scanned } = await browser.storage.session.get("scanned");
  if (scanned) return;
  const [{ sites }, tabs] = await Promise.all([getSettings(), browser.tabs.query({})]);
  const marks = { scanned: true };
  for (const tab of tabs) {
    if (tab.incognito) continue;
    const site = siteForUrl(tab.url, sites);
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
const pad = (n) => String(n).padStart(2, "0");
const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const dayKey = (d) => `${monthKey(d)}-${pad(d.getDate())}`;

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

// Current totals from saved `stats`; ones saved on an earlier day or month
// count as zero.
function usageNow(stats) {
  const s = stats || {};
  const now = new Date();
  const today = s.day === dayKey(now);
  const month = s.month === monthKey(now);
  return {
    dayVisits: today ? s.dayVisits || 0 : 0,
    dayMs: today ? s.dayMs || 0 : 0,
    dayBack: today ? s.dayBack || 0 : 0,
    monthVisits: month ? s.monthVisits || 0 : 0,
    monthMs: month ? s.monthMs || 0 : 0,
    monthBack: month ? s.monthBack || 0 : 0,
  };
}

/* ---------- visit logic ---------- */

// "www.reddit.com" -> ["www.reddit.com", "reddit.com", "com"]: every site
// this host could belong to, so their keys can be read before the site list.
function hostSuffixes(host) {
  const parts = String(host || "").toLowerCase().replace(/\.$/, "").split(".");
  return parts.map((_, i) => parts.slice(i).join("."));
}

// reason: "load" (page loaded) or "return" (tab became visible again).
async function handleCheck(host, tabId, reason, priv) {
  await sessionReady;
  // One read per storage area: settings, usage and the "last active" time
  // of every site the host could be on; this tab's pass and reopened mark.
  const actives = Object.fromEntries(hostSuffixes(host).map((x) => [activeKey(x), 0]));
  const tabKeys = tabId == null ? [] : [allowKey(tabId), restoredKey(tabId)];
  const [s, tabMarks] = await Promise.all([
    browser.storage.local.get({ ...DEFAULTS, stats: null, ...actives }),
    tabKeys.length ? browser.storage.session.get(tabKeys) : {},
  ]);
  if (!Array.isArray(s.sites)) s.sites = [];
  const site = siteForHost(host, s.sites);
  if (!site) return { prompt: false };

  const awayTooLong = () => Date.now() - (s[activeKey(site)] || 0) > s.awayMinutes * 60_000;

  // The site a reopened tab was on, used once: the mark is removed.
  let restored = null;
  if (reason !== "return" && tabId != null && tabMarks[restoredKey(tabId)]) {
    restored = tabMarks[restoredKey(tabId)];
    await browser.storage.session.remove(restoredKey(tabId));
  }

  let prompt = true;
  if (reason === "return") {
    prompt = s.askOnReturn && (s.mode !== "away" || awayTooLong());
  } else if (restored === site && !s.askOnRestore) {
    prompt = false;
    await browser.storage.session.set({ [allowKey(tabId)]: site });
    if (!priv) await browser.storage.local.set({ [activeKey(site)]: Date.now() });
  } else if (s.mode === "away") {
    prompt = awayTooLong();
  } else if (tabId != null) {
    prompt = tabMarks[allowKey(tabId)] !== site;
  }

  return {
    prompt,
    site,
    usage: prompt && s.showStatsOnPause ? usageNow(s.stats) : null,
    askOnReturn: !!s.askOnReturn,
    theme: s.theme === "light" || s.theme === "dark" ? s.theme : "auto",
    size: ["small", "medium", "large", "xl"].includes(s.size) ? s.size : "large",
    seconds: s.seconds,
    message: String(s.message || "").trim() || DEFAULTS.message,
  };
}

async function handleContinue(site, tabId, priv) {
  const { sites } = await getSettings();
  if (!sites.includes(site)) return;
  const writes = [];
  // Private tabs: nothing is written to storage.local (no stats either).
  if (!priv) writes.push(addStats(1, null, 0, { [activeKey(site)]: Date.now() }));
  if (tabId != null) writes.push(browser.storage.session.set({ [allowKey(tabId)]: site }));
  await Promise.all(writes);
}

async function markActive(site, ms, at, priv) {
  if (priv) return;
  const { sites } = await getSettings();
  if (sites.includes(site)) {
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

async function handleNope(tabId, closeTab, priv) {
  if (!priv) {
    const { turnedBack } = await browser.storage.local.get({ turnedBack: 0 });
    await Promise.all([
      browser.storage.local.set({ turnedBack: (Number(turnedBack) || 0) + 1 }),
      addStats(0, null, 1),
    ]);
  }
  if (closeTab) await closeTabSafely(tabId);
}

async function closeTabSafely(tabId) {
  if (tabId == null) return;
  try {
    await browser.tabs.remove(tabId);
  } catch {
    // Tab already gone.
  }
}

/* ---------- top-level event handlers ---------- */

// Adds a listener without ever throwing. Firefox for Android rejects some
// arguments (e.g. tabs.onUpdated's filter) and may lack some events. An
// uncaught throw here would stop this script and skip every listener after
// it, which is how 1.0.2 and 1.0.3 broke on Android (no pause screen, so no
// visits or time either). So: try with the extra arguments, then without,
// and otherwise log and carry on.
function listen(event, name, fn, ...extra) {
  try {
    event.addListener(fn, ...extra);
    return;
  } catch (e) {
    if (!extra.length) {
      console.warn(`Second Thought: ${name} unavailable`, e);
      return;
    }
  }
  try {
    event.addListener(fn);
  } catch (e) {
    console.warn(`Second Thought: ${name} unavailable`, e);
  }
}

listen(browser.runtime.onMessage, "runtime.onMessage", (msg, sender) => {
  const tabId = sender.tab ? sender.tab.id : undefined;
  const priv = !!(sender.tab && sender.tab.incognito);
  switch (msg && msg.type) {
    case "check":
      return handleCheck(msg.host, tabId, msg.reason === "return" ? "return" : "load", priv);
    case "continue":
      return handleContinue(msg.site, tabId, priv);
    case "active":
      return markActive(msg.site, msg.ms, msg.at, priv);
    case "nope":
      return handleNope(tabId, !!msg.close, priv);
    case "close":
      return closeTabSafely(tabId);
    case "sync":
      // From the settings page right after a site is granted, in case the
      // permission event doesn't arrive (Android).
      return syncRegistrations();
  }
  return undefined;
});

// A tab that leaves the site loses its pass and its "reopened" mark.
//
// No "tabs" permission: Firefox only reveals a tab's URL when the add-on has
// host access to it, i.e. when the tab is on one of the user's (granted)
// sites. So a missing URL means the tab is somewhere else. "status" is in the
// filter because it fires on every page load even when the URL is hidden.
async function onTabUpdated(tabId, changeInfo, tab) {
  const url = changeInfo.url || (tab && tab.url);
  if (url === "about:blank") return;
  // A hidden URL can also be a brief placeholder while a page loads, so
  // only trust it once the page has finished loading.
  if (!url && changeInfo.status !== "complete") return;
  await sessionReady;
  const keys = [allowKey(tabId), restoredKey(tabId)];
  const passes = await browser.storage.session.get(keys);
  if (!Object.keys(passes).length) return;
  const { sites } = await getSettings();
  const site = url ? siteForUrl(url, sites) : null;
  const stale = keys.filter((k) => k in passes && passes[k] !== site);
  if (stale.length) await browser.storage.session.remove(stale);
}

// Without the filter the handler sees more events, but it only acts on URL
// and status changes anyway (Firefox for Android rejects the filter).
listen(browser.tabs && browser.tabs.onUpdated, "tabs.onUpdated", onTabUpdated, {
  properties: ["url", "status"],
});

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
  if (details.reason === "install") {
    browser.runtime.openOptionsPage();
  }
});

// Re-check registrations whenever this page wakes up, not only on specific
// events, so a missed event can't leave a granted site without its pause
// screen. It's cheap and does nothing if everything already matches.
syncRegistrations();
