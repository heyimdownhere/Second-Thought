"use strict";

/* Second Thought: settings (also the toolbar popup). Every change saves itself. */

const DEFAULTS = {
  sites: [],
  seconds: 10,
  message: "Is this really needed?",
  mode: "every",
  awayMinutes: 15,
  askOnRestore: true,
  askOnReturn: false,
  showStatsOnPause: false,
  theme: "auto", // "auto" | "light" | "dark"
  size: "large", // pause screen: "small" | "medium" | "large" | "xl"
  turnedBack: 0,
  stats: {},
};
const PRESETS = [5, 10, 30, 60];
const MESSAGES = [
  "Is this really needed?",
  "What were you about to do instead?",
  "Will future you be glad you did this?",
  "Is this the best use of your time right now?",
  "Take a breath. Do you really want this?",
];
const CUSTOM = "custom";

// Apply the last-used theme right away (localStorage is synchronous), so
// the popup doesn't flash the wrong colors before storage.local loads.
function applyTheme(theme) {
  const t = theme === "light" || theme === "dark" ? theme : "auto";
  if (t === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
  try {
    localStorage.setItem("theme", t);
  } catch {
    // Storage unavailable; the theme still applies for this view.
  }
}
try {
  applyTheme(localStorage.getItem("theme"));
} catch {
  // ignore
}

const $ = (id) => document.getElementById(id);
const els = {
  form: $("add-form"),
  siteInput: $("site-input"),
  siteError: $("site-error"),
  list: $("site-list"),
  empty: $("sites-empty"),
  presets: [...document.querySelectorAll("[data-seconds]")],
  customToggle: $("custom-toggle"),
  customRow: $("custom-row"),
  custom: $("custom-seconds"),
  messageChoice: $("message-choice"),
  message: $("message"),
  modes: [...document.querySelectorAll('input[name="mode"]')],
  awayMinutes: $("away-minutes"),
  askRestore: $("ask-restore"),
  askReturn: $("ask-return"),
  showStats: $("show-stats"),
  themes: [...document.querySelectorAll("[data-theme-choice]")],
  sizes: [...document.querySelectorAll("[data-size-choice]")],
  counter: $("counter"),
  visitsDay: $("visits-day"),
  visitsDayUnit: $("visits-day-unit"),
  visitsMonth: $("visits-month"),
  visitsMonthUnit: $("visits-month-unit"),
  timeDay: $("time-day"),
  timeMonth: $("time-month"),
  backDay: $("back-day"),
  backMonth: $("back-month"),
  savedDay: $("saved-day"),
  savedMonth: $("saved-month"),
  savedNote: $("saved-note"),
  toast: $("toast"),
};

let state = { ...DEFAULTS };
let granted = new Set(); // sites whose host permission is granted
let registered = null; // sites whose pause script is registered (null: can't tell)
let starting = new Set(); // granted sites being (re)registered right now

/* ---------- helpers ---------- */

function patternFor(site) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(site) ? `*://${site}/*` : `*://*.${site}/*`;
}

// "https://www.reddit.com/r/foo" -> "reddit.com". Returns null if unusable.
function normalizeSite(raw) {
  let s = String(raw || "").trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^\*\./, "");
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = "http://" + s;
  let host;
  try {
    const url = new URL(s);
    if (!/^https?:$/.test(url.protocol)) return null;
    host = url.hostname;
  } catch {
    return null;
  }
  host = host.replace(/\.$/, "").replace(/^www\d*\./, "");
  if (!/^[a-z0-9.-]+$/.test(host)) return null; // also rejects IPv6
  if (!host.includes(".") && host !== "localhost") return null;
  if (host.split(".").some((part) => !part)) return null;
  return host;
}

const save = (values) => browser.storage.local.set(values).then(() => toast("Saved"));

function debounce(fn, ms) {
  let t;
  const run = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  run.flush = (...args) => {
    clearTimeout(t);
    fn(...args);
  };
  return run;
}

let toastTimer;
function toast(text) {
  els.toast.textContent = text;
  els.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("show"), 1600);
}

function clampInt(value, min, max) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/* ---------- sites ---------- */

function showSiteError(text) {
  els.siteError.textContent = text;
  els.siteError.hidden = !text;
  els.siteInput.setAttribute("aria-invalid", text ? "true" : "false");
}

function onAdd(e) {
  e.preventDefault();
  const site = normalizeSite(els.siteInput.value);
  if (!site) {
    showSiteError(els.siteInput.value.trim() ? "That doesn't look like a site. Try something like reddit.com." : "");
    els.siteInput.focus();
    return;
  }
  if (state.sites.includes(site)) {
    showSiteError(`${site} is already on your list.`);
    return;
  }
  const parent = state.sites.find((s) => site.endsWith("." + s));
  if (parent) {
    showSiteError(`Already covered by ${parent}.`);
    return;
  }

  // Adding reddit.com makes an existing old.reddit.com redundant.
  const covered = state.sites.filter((s) => s.endsWith("." + site));
  const next = state.sites.filter((s) => !covered.includes(s)).concat(site);

  // Both calls start synchronously, inside the click/Enter. permissions.request
  // needs the user gesture, and on desktop the popup may close while
  // Firefox shows the prompt. The site is already saved, and the background
  // script registers it as soon as the permission is granted.
  const saved = browser.storage.local.set({ sites: next });
  const asked = browser.permissions.request({ origins: [patternFor(site)] });

  state.sites = next;
  els.siteInput.value = "";
  showSiteError("");
  renderSites();
  for (const s of covered) dropSiteData(s);

  Promise.all([saved, asked]).then(
    async ([, ok]) => {
      if (ok) {
        granted.add(site);
        await activate(site);
      }
      renderSites();
      toast(ok ? `Added ${site}` : `${site} needs permission`);
    },
    () => refreshPermissions().then(() => toast(`${site} needs permission`))
  );
}

// The background also re-syncs on the permission event, but Firefox for
// Android doesn't reliably deliver it, so tell it directly too. Resolves
// once the background has finished (or can't be reached).
async function askBackgroundToSync() {
  try {
    await browser.runtime.sendMessage({ type: "sync" });
  } catch {
    // runtime unavailable (tests) or background unreachable; the permission
    // event and the background's own re-sync on wake-up still cover it.
  }
}

// Which sites really have their pause script registered right now.
async function loadRegistered() {
  try {
    const scripts = await browser.scripting.getRegisteredContentScripts();
    return new Set(
      scripts.map((x) => x.id).filter((id) => id.startsWith("site:")).map((id) => id.slice("site:".length))
    );
  } catch {
    return null; // can't tell, so don't show a worrying state
  }
}

// Registers a granted site's pause script and shows "Starting…" meanwhile.
async function activate(site) {
  starting.add(site);
  renderSites();
  await askBackgroundToSync();
  registered = await loadRegistered();
  starting.delete(site);
}

function grant(site) {
  browser.permissions.request({ origins: [patternFor(site)] }).then(async (ok) => {
    if (ok) {
      granted.add(site);
      await activate(site);
      renderSites();
      toast(`${site} is ready`);
    }
  });
}

async function fix(site) {
  await activate(site);
  renderSites();
  toast(registered && !registered.has(site) ? "Still not active. Try removing the site and adding it again." : `${site} is active`);
}

function removeSite(site) {
  state.sites = state.sites.filter((s) => s !== site);
  browser.storage.local.set({ sites: state.sites });
  dropSiteData(site);
  renderSites();
  toast(`Removed ${site}`);
  els.siteInput.focus();
}

function dropSiteData(site) {
  browser.storage.local.remove(`active:${site}`);
  browser.permissions.remove({ origins: [patternFor(site)] }).catch(() => {});
  granted.delete(site);
}

// Every host permission granted to the add-on, in one call.
async function grantedOrigins() {
  try {
    return new Set((await browser.permissions.getAll()).origins || []);
  } catch {
    return new Set(); // getAll unavailable: loadGranted asks site by site
  }
}

// Which of `sites` have their host permission. One permissions.getAll()
// covers the usual case; a site whose exact pattern isn't in it (say Firefox
// lists it another way, or a broader grant covers it) is asked about on its own.
async function loadGranted(sites, origins) {
  origins = await (origins || grantedOrigins());
  const unsure = sites.filter((s) => !origins.has(patternFor(s)));
  const results = await Promise.all(
    unsure.map((s) => browser.permissions.contains({ origins: [patternFor(s)] }).catch(() => false))
  );
  const extra = new Set(unsure.filter((_, i) => results[i]));
  return new Set(sites.filter((s) => origins.has(patternFor(s)) || extra.has(s)));
}

// Granted but not registered: the background may just be catching up, so
// those rows say "Starting…" until it has had a chance to register them.
function missingSites() {
  return registered ? state.sites.filter((s) => granted.has(s) && !registered.has(s)) : [];
}

// Asks the background to register the missing sites, then shows the result.
async function settleMissing() {
  const missing = missingSites();
  if (missing.length) {
    starting = new Set(missing);
    renderSites();
    await askBackgroundToSync();
    registered = await loadRegistered();
    starting = new Set();
  }
  renderSites();
}

async function refreshPermissions() {
  [granted, registered] = await Promise.all([loadGranted(state.sites), loadRegistered()]);
  await settleMissing();
}

function statusChip(kind, label) {
  const chip = document.createElement("span");
  chip.className = `status ${kind}`;
  chip.textContent = label;
  return chip;
}

function renderSites() {
  const items = state.sites.map((site) => {
    const li = document.createElement("li");

    const main = document.createElement("div");
    main.className = "site-main";
    const name = document.createElement("span");
    name.className = "site-name";
    name.textContent = site;
    main.append(name);

    li.append(main);

    // One of: needs permission, starting, not active, or active.
    if (!granted.has(site)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "grant";
      btn.textContent = "Needs permission · tap to grant";
      btn.addEventListener("click", () => grant(site));
      main.append(btn);
    } else if (starting.has(site)) {
      li.append(statusChip("starting", "Starting…"));
    } else if (registered === null || registered.has(site)) {
      li.append(statusChip("active", "Active"));
    } else {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "grant";
      btn.textContent = "Not active · tap to fix";
      btn.addEventListener("click", () => fix(site));
      main.append(btn);
    }

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove";
    remove.textContent = "✕";
    remove.setAttribute("aria-label", `Remove ${site}`);
    remove.addEventListener("click", () => removeSite(site));

    li.append(remove);
    return li;
  });
  els.list.replaceChildren(...items);
  els.empty.hidden = state.sites.length > 0;
}

/* ---------- wait time ---------- */

let customSecondsOpen = false; // "Custom" tapped, even if the value is a preset

function renderSeconds() {
  const custom = customSecondsOpen || !PRESETS.includes(state.seconds);
  for (const b of els.presets) {
    b.setAttribute("aria-pressed", String(!custom && Number(b.dataset.seconds) === state.seconds));
  }
  els.customToggle.setAttribute("aria-pressed", String(custom));
  els.customRow.hidden = !custom;
  if (document.activeElement !== els.custom) {
    els.custom.value = String(state.seconds);
    els.custom.removeAttribute("aria-invalid");
  }
}

for (const b of els.presets) {
  b.addEventListener("click", () => {
    customSecondsOpen = false;
    state.seconds = Number(b.dataset.seconds);
    renderSeconds();
    save({ seconds: state.seconds });
  });
}

els.customToggle.addEventListener("click", () => {
  customSecondsOpen = true;
  renderSeconds();
  els.custom.focus();
  els.custom.select();
});

const saveCustomSeconds = debounce(() => {
  const n = clampInt(els.custom.value, 1, 3600);
  els.custom.setAttribute("aria-invalid", n ? "false" : "true");
  if (!n || n === state.seconds) return;
  state.seconds = n;
  save({ seconds: n });
}, 600);

els.custom.addEventListener("input", saveCustomSeconds);
els.custom.addEventListener("blur", () => {
  saveCustomSeconds.flush();
  renderSeconds();
});

/* ---------- message ---------- */

let customMessageOpen = false; // "Write my own…" chosen

for (const [i, text] of MESSAGES.entries()) {
  els.messageChoice.append(new Option(text, String(i)));
}
els.messageChoice.append(new Option("Write my own…", CUSTOM));

function renderMessage() {
  const preset = MESSAGES.indexOf(state.message);
  const custom = customMessageOpen || preset < 0;
  els.messageChoice.value = custom ? CUSTOM : String(preset);
  els.message.hidden = !custom;
  if (document.activeElement !== els.message && preset < 0) {
    els.message.value = state.message;
  }
}

els.messageChoice.addEventListener("change", () => {
  if (els.messageChoice.value === CUSTOM) {
    customMessageOpen = true;
    els.message.value = MESSAGES.includes(state.message) ? "" : state.message;
    renderMessage();
    els.message.focus();
    return;
  }
  customMessageOpen = false;
  state.message = MESSAGES[Number(els.messageChoice.value)];
  renderMessage();
  save({ message: state.message });
});

const saveMessage = debounce(() => {
  const value = els.message.value.trim();
  if (!value || value === state.message) return;
  state.message = value;
  save({ message: value });
}, 600);

els.message.addEventListener("input", saveMessage);
els.message.addEventListener("blur", () => {
  saveMessage.flush();
  // Left empty: go back to showing the current message in the list.
  if (!els.message.value.trim()) {
    customMessageOpen = false;
    renderMessage();
  }
});

/* ---------- when to ask ---------- */

function renderMode() {
  for (const r of els.modes) r.checked = r.value === state.mode;
  els.awayMinutes.disabled = state.mode !== "away";
  if (document.activeElement !== els.awayMinutes) {
    els.awayMinutes.value = String(state.awayMinutes);
    els.awayMinutes.removeAttribute("aria-invalid");
  }
}

for (const r of els.modes) {
  r.addEventListener("change", () => {
    if (!r.checked) return;
    state.mode = r.value;
    renderMode();
    save({ mode: state.mode });
    if (state.mode === "away") {
      els.awayMinutes.focus();
      els.awayMinutes.select();
    }
  });
}

const saveMinutes = debounce(() => {
  const n = clampInt(els.awayMinutes.value, 1, 1440);
  els.awayMinutes.setAttribute("aria-invalid", n ? "false" : "true");
  if (!n || n === state.awayMinutes) return;
  state.awayMinutes = n;
  save({ awayMinutes: n });
}, 600);

els.awayMinutes.addEventListener("input", saveMinutes);
els.awayMinutes.addEventListener("blur", () => {
  saveMinutes.flush();
  renderMode();
});

for (const [el, key] of [
  [els.askRestore, "askOnRestore"],
  [els.askReturn, "askOnReturn"],
  [els.showStats, "showStatsOnPause"],
]) {
  el.addEventListener("change", () => {
    state[key] = el.checked;
    save({ [key]: el.checked });
  });
}

function renderToggles() {
  els.askRestore.checked = !!state.askOnRestore;
  els.askReturn.checked = !!state.askOnReturn;
  els.showStats.checked = !!state.showStatsOnPause;
}

/* ---------- usage ---------- */

const pad = (n) => String(n).padStart(2, "0");
const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const dayKey = (d) => `${monthKey(d)}-${pad(d.getDate())}`;

function formatDuration(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (ms > 0 && minutes === 0) return "<1m";
  const h = Math.floor(minutes / 60);
  return h ? `${h}h ${minutes % 60}m` : `${minutes}m`;
}

function renderStats() {
  const s = state.stats || {};
  const now = new Date();
  // Totals saved on an earlier day or month count as zero now.
  const today = s.day === dayKey(now);
  const month = s.month === monthKey(now);
  const visitsDay = today ? s.dayVisits || 0 : 0;
  const visitsMonth = month ? s.monthVisits || 0 : 0;
  els.visitsDay.textContent = String(visitsDay);
  els.visitsDayUnit.textContent = visitsDay === 1 ? "visit" : "visits";
  els.visitsMonth.textContent = String(visitsMonth);
  els.visitsMonthUnit.textContent = visitsMonth === 1 ? "visit" : "visits";
  els.timeDay.textContent = formatDuration(today ? s.dayMs || 0 : 0);
  els.timeMonth.textContent = formatDuration(month ? s.monthMs || 0 : 0);

  // Time saved = times turned back × your average visit length. The
  // average uses all-time totals; before 1.2.0 only this month's existed.
  const backDay = today ? s.dayBack || 0 : 0;
  const backMonth = month ? s.monthBack || 0 : 0;
  els.backDay.textContent = String(backDay);
  els.backMonth.textContent = String(backMonth);
  const visits = s.allVisits ?? (month ? s.monthVisits || 0 : 0);
  const spent = s.allMs ?? (month ? s.monthMs || 0 : 0);
  const avg = visits > 0 ? spent / visits : null;
  els.savedDay.textContent = avg === null ? "—" : formatDuration(backDay * avg);
  els.savedMonth.textContent = avg === null ? "—" : formatDuration(backMonth * avg);
  els.savedNote.textContent =
    avg === null
      ? "Time saved shows up after your first visit, once there's an average to go by."
      : `Time saved is an estimate: each time you turned back × your average visit (${formatDuration(avg)}).`;
}

/* ---------- theme ---------- */

function renderTheme() {
  for (const b of els.themes) {
    b.setAttribute("aria-pressed", String(b.dataset.themeChoice === state.theme));
  }
  applyTheme(state.theme);
}

for (const b of els.themes) {
  b.addEventListener("click", () => {
    state.theme = b.dataset.themeChoice;
    renderTheme();
    save({ theme: state.theme });
  });
}

/* ---------- pause screen size ---------- */

function renderSize() {
  for (const b of els.sizes) {
    b.setAttribute("aria-pressed", String(b.dataset.sizeChoice === state.size));
  }
}

for (const b of els.sizes) {
  b.addEventListener("click", () => {
    state.size = b.dataset.sizeChoice;
    renderSize();
    save({ size: state.size });
  });
}

/* ---------- counter ---------- */

function renderCounter() {
  const n = state.turnedBack;
  els.counter.textContent = `You've turned back ${n} ${n === 1 ? "time" : "times"}.`;
}

/* ---------- wiring ---------- */

function renderAll() {
  renderSites();
  renderSeconds();
  renderMessage();
  renderMode();
  renderToggles();
  renderTheme();
  renderSize();
  renderCounter();
  renderStats();
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  const keys = Object.keys(DEFAULTS).filter((key) => key in changes);
  if (!keys.length) return; // e.g. "active:<site>" heartbeats
  for (const key of keys) state[key] = changes[key].newValue ?? DEFAULTS[key];
  // Stats change every 30 s while a site is open: redraw only the tiles,
  // so the rest of the page doesn't jump while it's being used.
  if (keys.every((key) => key === "stats")) return renderStats();
  renderAll();
  if (keys.includes("sites")) refreshPermissions();
});

browser.permissions.onAdded.addListener(refreshPermissions);
browser.permissions.onRemoved.addListener(refreshPermissions);

els.form.addEventListener("submit", onAdd);
els.siteInput.addEventListener("input", () => showSiteError(""));

(async function init() {
  // Settings, permissions and registrations are all read before the first
  // draw, so a granted site never flashes "Needs permission" and the list
  // doesn't jump once they arrive.
  const [stored, origins, reg] = await Promise.all([
    browser.storage.local.get(DEFAULTS),
    grantedOrigins(),
    loadRegistered(),
  ]);
  state = { ...DEFAULTS, ...stored };
  if (!Array.isArray(state.sites)) state.sites = [];
  granted = await loadGranted(state.sites, origins);
  registered = reg;
  starting = new Set(missingSites());
  renderAll();
  if (!state.sites.length) els.siteInput.focus();
  await settleMissing();
})();
