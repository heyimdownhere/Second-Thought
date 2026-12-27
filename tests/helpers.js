// Shared by the tests and tools/store-screenshots.js.

let failures = 0;
function ok(cond, name) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) failures++;
}
function finish() {
  console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
  process.exit(failures ? 1 : 0);
}

// The keys that saved stats carry: { day: "2026-01-31", month: "2026-01" }.
function todayKeys() {
  const now = new Date(), pad = (n) => String(n).padStart(2, "0");
  const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  return { day: `${month}-${pad(now.getDate())}`, month };
}

// A fake browser.* for the settings page. Runs in the page, before its scripts.
// `granted0`: origins with permission; `registered0`: sites whose pause script
// is registered. The background registers a granted site when it gets the "sync"
// message, unless `syncBroken`.
function settingsMock({ data, granted0, registered0 = [], syncBroken = false }) {
  const granted = new Set(granted0);
  const registered = new Set(registered0);
  window.__syncBroken = syncBroken;
  window.__data = data;
  window.__asked = [];
  const L = { st: [], pa: [], pr: [] };
  const ev = (a) => ({ addListener: (f) => a.push(f) });
  window.browser = {
    storage: {
      local: {
        async get(k) { return Object.fromEntries(Object.entries(k).map(([x, d]) => [x, x in data ? data[x] : d])); },
        async set(o) {
          const c = {};
          for (const [k, v] of Object.entries(o)) { c[k] = { newValue: v }; data[k] = v; }
          L.st.forEach((f) => f(c, "local"));
        },
        async remove(k) { delete data[k]; },
      },
      onChanged: ev(L.st),
    },
    permissions: {
      async contains({ origins }) { window.__asked.push(...origins); return origins.every((o) => granted.has(o) || granted.has("*://*/*")); },
      async getAll() { return { permissions: ["storage", "scripting"], origins: [...granted] }; },
      async request({ origins }) { origins.forEach((o) => granted.add(o)); L.pa.forEach((f) => f()); return true; },
      async remove({ origins }) { origins.forEach((o) => granted.delete(o)); return true; },
      onAdded: ev(L.pa),
      onRemoved: ev(L.pr),
    },
    scripting: {
      async getRegisteredContentScripts() { return [...registered].map((site) => ({ id: "site:" + site })); },
    },
    runtime: {
      async sendMessage(m) {
        if (m && m.type === "sync" && !window.__syncBroken) {
          for (const site of data.sites) if (granted.has(`*://*.${site}/*`)) registered.add(site);
        }
      },
    },
  };
}

module.exports = { ok, finish, todayKeys, settingsMock };
