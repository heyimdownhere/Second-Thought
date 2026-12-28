"use strict";

/*
 * Second Thought: settings (also the toolbar popup). Every change saves itself.
 * DEFAULTS and the helpers it shares with the background are in shared.js.
 */

const PRESET_SECONDS = [5, 10, 30, 60];
const MESSAGES = [
  "Is this really needed?",
  "What were you about to do instead?",
  "Will future you be glad you did this?",
  "Is this the best use of your time right now?",
  "Take a breath. Do you really want this?",
];
const CUSTOM = "custom";
const SAVE_DELAY = 600; // ms after the last keystroke

// The last-used theme is also in localStorage, which is synchronous: applying
// it right away keeps the popup from flashing the wrong colors.
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem("theme", theme);
  } catch {
    // Storage unavailable; the theme still applies for this view.
  }
}
try {
  applyTheme(localStorage.getItem("theme") || DEFAULTS.theme);
} catch {
  // Storage unavailable: "auto" until the settings load.
}

const $ = (id) => document.getElementById(id);

let state = { ...DEFAULTS, stats: {} };
let granted = new Set(); // sites whose host permission is granted
let registered = null; // sites whose pause script is registered (null: can't tell)
const starting = new Set(); // granted sites being (re)registered right now

/* ---------- helpers ---------- */

// "https://www.reddit.com/r/foo" -> "reddit.com". Returns null if unusable.
function normalizeSite(raw) {
  let s = raw.trim().toLowerCase().replace(/^\*\./, "");
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = "http://" + s;
  let url;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.replace(/\.$/, "").replace(/^www\d*\./, "");
  if (!/^[a-z0-9.-]+$/.test(host)) return null; // also rejects IPv6
  if (!host.includes(".") && host !== "localhost") return null;
  return host.split(".").every(Boolean) ? host : null;
}

function save(key, value) {
  state[key] = value;
  browser.storage.local.set({ [key]: value }).then(() => toast("Saved"));
}

// Calls `saveNow` once typing stops, or when the field is left (followed by
// `render`, to show the saved value if what was typed isn't valid).
function saveWhileTyping(input, saveNow, render) {
  let timer;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(saveNow, SAVE_DELAY);
  });
  input.addEventListener("blur", () => {
    clearTimeout(timer);
    saveNow();
    render();
  });
}

function numberField(input, key, render) {
  saveWhileTyping(input, () => {
    const n = Number(input.value);
    const valid = Number.isInteger(n) && n >= Number(input.min) && n <= Number(input.max);
    input.setAttribute("aria-invalid", String(!valid));
    if (valid && n !== state[key]) save(key, n);
  }, render);
}

function showNumber(input, key) {
  if (document.activeElement === input) return;
  input.value = String(state[key]);
  input.removeAttribute("aria-invalid");
}

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 1600);
}

/* ---------- sites ---------- */

function showSiteError(text) {
  $("site-error").textContent = text;
  $("site-error").hidden = !text;
  $("site-input").setAttribute("aria-invalid", String(!!text));
}

async function onAdd(e) {
  e.preventDefault();
  const input = $("site-input");
  const site = normalizeSite(input.value);
  if (!site) {
    showSiteError(input.value.trim() ? "That doesn't look like a site. Try something like reddit.com." : "");
    input.focus();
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
  input.value = "";
  showSiteError("");
  renderSites();
  for (const s of covered) dropSiteData(s);

  let ok = false;
  try {
    [, ok] = await Promise.all([saved, asked]);
  } catch {
    await refreshPermissions();
  }
  if (ok) {
    granted.add(site);
    await activate([site]);
  }
  toast(ok ? `Added ${site}` : `${site} needs permission`);
}

// Which sites really have their pause script registered right now.
async function loadRegistered() {
  try {
    const scripts = await browser.scripting.getRegisteredContentScripts();
    return new Set(scripts.map((x) => x.id.slice(SCRIPT_PREFIX.length)));
  } catch {
    return null; // can't tell, so don't show a worrying state
  }
}

async function loadGranted(origins) {
  return new Set(await grantedSites(state.sites, origins).catch(() => []));
}

// Registers the pause script of granted sites, showing "Starting…" meanwhile.
// The background also re-syncs on the permission event, but Firefox for
// Android doesn't reliably deliver it, so tell it directly too.
async function activate(sites) {
  for (const site of sites) starting.add(site);
  renderSites();
  try {
    await browser.runtime.sendMessage({ type: "sync" });
  } catch {
    // Background unreachable; its own re-sync on wake-up still covers it.
  }
  registered = await loadRegistered();
  for (const site of sites) starting.delete(site);
  renderSites();
}

async function grant(site) {
  if (!(await browser.permissions.request({ origins: [patternFor(site)] }))) return;
  granted.add(site);
  await activate([site]);
  toast(`${site} is ready`);
}

async function fix(site) {
  await activate([site]);
  toast(isMissing(site) ? "Still not active. Try removing the site and adding it again." : `${site} is active`);
}

function removeSite(site) {
  state.sites = state.sites.filter((s) => s !== site);
  browser.storage.local.set({ sites: state.sites });
  dropSiteData(site);
  renderSites();
  toast(`Removed ${site}`);
  $("site-input").focus();
}

function dropSiteData(site) {
  browser.storage.local.remove(activeKey(site));
  browser.permissions.remove({ origins: [patternFor(site)] }).catch(() => {});
  granted.delete(site);
}

// Granted but not registered.
const isMissing = (site) => granted.has(site) && registered !== null && !registered.has(site);

async function refreshPermissions() {
  [granted, registered] = await Promise.all([loadGranted(), loadRegistered()]);
  await activateMissing();
}

// The background may just be catching up, so missing sites say "Starting…"
// until it has had a chance to register them.
async function activateMissing() {
  const missing = state.sites.filter(isMissing);
  if (missing.length) await activate(missing);
  else renderSites();
}

function element(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

function button(className, text, onClick) {
  const btn = element("button", className, text);
  btn.type = "button";
  btn.addEventListener("click", onClick);
  return btn;
}

function siteRow(site) {
  const main = element("div", "site-main", "");
  main.append(element("span", "site-name", site));
  const li = document.createElement("li");
  li.append(main);

  if (!granted.has(site)) {
    main.append(button("grant", "Needs permission · tap to grant", () => grant(site)));
  } else if (starting.has(site)) {
    li.append(element("span", "status starting", "Starting…"));
  } else if (isMissing(site)) {
    main.append(button("grant", "Not active · tap to fix", () => fix(site)));
  } else {
    li.append(element("span", "status active", "Active"));
  }

  const remove = button("remove", "✕", () => removeSite(site));
  remove.setAttribute("aria-label", `Remove ${site}`);
  li.append(remove);
  return li;
}

function renderSites() {
  $("site-list").replaceChildren(...state.sites.map(siteRow));
  $("sites-empty").hidden = state.sites.length > 0;
}

/* ---------- wait time ---------- */

let customSecondsOpen = false; // "Custom" tapped, even if the value is a preset
const secondsButtons = document.querySelectorAll("[data-seconds]");

function renderSeconds() {
  const custom = customSecondsOpen || !PRESET_SECONDS.includes(state.seconds);
  for (const b of secondsButtons) {
    b.setAttribute("aria-pressed", String(!custom && Number(b.dataset.seconds) === state.seconds));
  }
  $("custom-toggle").setAttribute("aria-pressed", String(custom));
  $("custom-row").hidden = !custom;
  showNumber($("custom-seconds"), "seconds");
}

for (const b of secondsButtons) {
  b.addEventListener("click", () => {
    customSecondsOpen = false;
    save("seconds", Number(b.dataset.seconds));
    renderSeconds();
  });
}

$("custom-toggle").addEventListener("click", () => {
  customSecondsOpen = true;
  renderSeconds();
  $("custom-seconds").focus();
  $("custom-seconds").select();
});

numberField($("custom-seconds"), "seconds", renderSeconds);

/* ---------- message ---------- */

let customMessageOpen = false; // "Write my own…" chosen
const messageChoice = $("message-choice");
const message = $("message");

messageChoice.append(...MESSAGES.map((text, i) => new Option(text, i)), new Option("Write my own…", CUSTOM));

function renderMessage() {
  const preset = MESSAGES.indexOf(state.message);
  const custom = customMessageOpen || preset < 0;
  messageChoice.value = custom ? CUSTOM : String(preset);
  message.hidden = !custom;
  if (document.activeElement !== message && preset < 0) message.value = state.message;
}

messageChoice.addEventListener("change", () => {
  customMessageOpen = messageChoice.value === CUSTOM;
  if (customMessageOpen) {
    message.value = MESSAGES.includes(state.message) ? "" : state.message;
    renderMessage();
    message.focus();
  } else {
    save("message", MESSAGES[Number(messageChoice.value)]);
    renderMessage();
  }
});

saveWhileTyping(
  message,
  () => {
    const value = message.value.trim();
    if (value && value !== state.message) save("message", value);
  },
  () => {
    // Left empty: go back to showing the current message in the list.
    if (message.value.trim()) return;
    customMessageOpen = false;
    renderMessage();
  }
);

/* ---------- when to ask ---------- */

const modes = document.querySelectorAll('input[name="mode"]');
const awayMinutes = $("away-minutes");

function renderMode() {
  for (const r of modes) r.checked = r.value === state.mode;
  awayMinutes.disabled = state.mode !== "away";
  showNumber(awayMinutes, "awayMinutes");
}

for (const r of modes) {
  r.addEventListener("change", () => {
    save("mode", r.value);
    renderMode();
    if (r.value === "away") {
      awayMinutes.focus();
      awayMinutes.select();
    }
  });
}

numberField(awayMinutes, "awayMinutes", renderMode);

/* ---------- switches, theme and pause screen size ---------- */

const SWITCHES = {
  "ask-restore": "askOnRestore",
  "ask-return": "askOnReturn",
  "show-stats": "showStatsOnPause",
};
const BUTTON_GROUPS = {
  "data-theme-choice": "theme",
  "data-size-choice": "size",
};

function renderChoices() {
  for (const [id, key] of Object.entries(SWITCHES)) $(id).checked = !!state[key];
  for (const [attr, key] of Object.entries(BUTTON_GROUPS)) {
    for (const b of document.querySelectorAll(`[${attr}]`)) {
      b.setAttribute("aria-pressed", String(b.getAttribute(attr) === state[key]));
    }
  }
  applyTheme(state.theme);
}

for (const [id, key] of Object.entries(SWITCHES)) {
  $(id).addEventListener("change", () => save(key, $(id).checked));
}

for (const [attr, key] of Object.entries(BUTTON_GROUPS)) {
  for (const b of document.querySelectorAll(`[${attr}]`)) {
    b.addEventListener("click", () => {
      save(key, b.getAttribute(attr));
      renderChoices();
    });
  }
}

/* ---------- usage ---------- */

// Also in content/pause.js, which can't load shared.js.
function formatDuration(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (ms > 0 && minutes === 0) return "<1m";
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

function renderStats() {
  const usage = usageNow(state.stats);
  // Time saved = times turned back × your average visit length. The
  // average uses all-time totals; before 1.2.0 only this month's existed.
  const { allVisits = usage.monthVisits, allMs = usage.monthMs } = state.stats || {};
  const average = allVisits > 0 ? allMs / allVisits : null;

  for (const period of ["day", "month"]) {
    const visits = usage[`${period}Visits`];
    const back = usage[`${period}Back`];
    $(`visits-${period}`).textContent = visits;
    $(`visits-${period}-unit`).textContent = visits === 1 ? "visit" : "visits";
    $(`time-${period}`).textContent = formatDuration(usage[`${period}Ms`]);
    $(`back-${period}`).textContent = back;
    $(`saved-${period}`).textContent = average === null ? "—" : formatDuration(back * average);
  }
  $("saved-note").textContent =
    average === null
      ? "Time saved shows up after your first visit, once there's an average to go by."
      : `Time saved is an estimate: each time you turned back × your average visit (${formatDuration(average)}).`;

  const n = state.turnedBack;
  $("counter").textContent = `You've turned back ${n} ${n === 1 ? "time" : "times"}.`;
}

/* ---------- wiring ---------- */

function renderAll() {
  renderSites();
  renderSeconds();
  renderMessage();
  renderMode();
  renderChoices();
  renderStats();
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  const keys = Object.keys(state).filter((key) => key in changes);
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

$("add-form").addEventListener("submit", onAdd);
$("site-input").addEventListener("input", () => showSiteError(""));

(async function init() {
  // Settings, permissions and registrations are all read before the first
  // draw, so a granted site never flashes "Needs permission" and the list
  // doesn't jump once they arrive.
  const origins = grantedOrigins();
  [state, registered] = await Promise.all([browser.storage.local.get(state), loadRegistered()]);
  if (!Array.isArray(state.sites)) state.sites = [];
  granted = await loadGranted(origins);
  for (const site of state.sites.filter(isMissing)) starting.add(site);
  renderAll();
  if (!state.sites.length) $("site-input").focus();
  await activateMissing();
})();
