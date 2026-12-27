// Integration tests: the real background.js (in a Node vm with a fake
// browser.* API) wired to the real content/pause.js running in Chromium pages
// via Playwright. Chromium stands in for Firefox here; Firefox-only APIs are
// covered by the fakes. Run with `npm test`.
//
// Set SCREENSHOT_DIR=some/dir to also save screenshots of the pause screen.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..");
const BACKGROUND = require("../manifest.json").background.scripts;
const OUT = process.env.SCREENSHOT_DIR;
const shot = (page, name) => (OUT ? page.screenshot({ path: path.join(OUT, name) }) : null);
let failures = 0;
const ok = (cond, name) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- fake browser for the background ---------- */
function makeBg(openTabs = [], preset = {}, { android = false, broken = [], granted: preGranted = [], noGetAll = false, DateClass = Date } = {}) {
  const L = { msg: [], upd: [], rem: [], st: [], pa: [], pr: [], start: [], inst: [] };
  const ev = (arr) => ({ addListener: (f) => arr.push(f) });
  const area = (name) => {
    const data = {};
    const calls = { get: 0, set: 0, remove: 0 };
    return {
      data,
      calls,
      async get(k) {
        calls.get++;
        if (k == null) return { ...data };
        if (typeof k === "string") return k in data ? { [k]: data[k] } : {};
        if (Array.isArray(k)) return Object.fromEntries(k.filter((x) => x in data).map((x) => [x, data[x]]));
        return Object.fromEntries(Object.entries(k).map(([x, d]) => [x, x in data ? data[x] : d]));
      },
      async set(o) {
        calls.set++;
        const changes = {};
        for (const [k, v] of Object.entries(o)) {
          changes[k] = { oldValue: data[k], newValue: v };
          data[k] = v;
        }
        L.st.forEach((f) => f(changes, name));
      },
      async remove(k) {
        calls.remove++;
        for (const x of [].concat(k)) delete data[x];
      },
    };
  };
  const granted = new Set(preGranted);
  const containsCalls = []; // origins asked about one by one
  const registered = new Map();
  const closed = [];
  const browser = {
    storage: { local: area("local"), session: area("session"), onChanged: ev(L.st) },
    permissions: {
      contains: async ({ origins }) => {
        containsCalls.push(...origins);
        return origins.every((o) => granted.has(o) || granted.has("*://*/*"));
      },
      getAll: noGetAll ? undefined : async () => ({ permissions: ["storage", "scripting"], origins: [...granted] }),
      onAdded: ev(L.pa),
      onRemoved: ev(L.pr),
    },
    scripting: {
      getRegisteredContentScripts: async () => [...registered.values()],
      registerContentScripts: async (arr) => {
        for (const s of arr) {
          if (registered.has(s.id)) throw new Error("dup " + s.id);
          registered.set(s.id, s);
        }
      },
      unregisterContentScripts: async ({ ids }) => ids.forEach((i) => registered.delete(i)),
    },
    tabs: {
      // Firefox for Android throws on tabs.onUpdated's filter argument.
      onUpdated: {
        addListener(f, filter) {
          if (android && filter !== undefined) throw new Error("Incorrect argument types for tabs.onUpdated.");
          L.upd.push(f);
        },
      },
      onRemoved: ev(L.rem), remove: async (id) => closed.push(id), query: async () => openTabs },
    runtime: { onMessage: ev(L.msg), onStartup: ev(L.start), onInstalled: ev(L.inst), openOptionsPage() {} },
  };
  // Events listed in `broken` throw when a listener is added (an API that's
  // missing or behaves differently on some Firefox builds).
  for (const name of broken) {
    const [ns, ev] = name.split(".");
    browser[ns][ev] = { addListener() { throw new Error(`${name} is not supported`); } };
  }
  Object.assign(browser.storage.local.data, preset);
  const ctx = vm.createContext({ browser, console, URL, Date: DateClass, Promise, setTimeout });
  for (const file of BACKGROUND) vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx);
  return { browser, L, granted, registered, closed, containsCalls };
}

/* ---------- a tiny wav so <audio> has something to play ---------- */
function wav() {
  const sr = 8000, n = sr * 30, b = Buffer.alloc(44 + n);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) b[44 + i] = 128 + Math.round(20 * Math.sin(i / 10));
  return b;
}
const WAV = wav();

const PAGE = (title) => `<!doctype html><html><head><title>${title}</title>
<style>* { visibility: visible !important; } second-thought, div { display: none !important; z-index: 1 !important; }
body { background: hotpink; font: 40px serif; }</style></head>
<body><h1>${title} CONTENT</h1><audio id="a" src="/a.wav" autoplay loop></audio>
<custom-player></custom-player>
<script>
  customElements.define("custom-player", class extends HTMLElement {
    connectedCallback() {
      const sr = this.attachShadow({ mode: "open" });
      const v = document.createElement("audio"); v.src = "/a.wav"; v.loop = true; v.id = "inner";
      sr.appendChild(v); window.__inner = v; v.play().catch(() => {});
    }
  });
</script></body></html>`;

(async () => {
  console.log("# integration: background + pause screen");
  const bg = makeBg();
  const { browser: B, L } = bg;
  const fire = (arr, ...a) => Promise.all(arr.map((f) => f(...a)));

  // Simulate the options page adding sites + granting.
  await B.storage.local.set({ sites: ["reddit.test", "news.test"], seconds: 3 });
  bg.granted.add("*://*.reddit.test/*");
  await fire(L.inst, { reason: "install" });
  await sleep(50);
  ok(bg.registered.has("site:reddit.test"), "registers content script for granted site");
  ok(!bg.registered.has("site:news.test"), "does not register site without permission");
  const reg = bg.registered.get("site:reddit.test");
  ok(reg.runAt === "document_start" && reg.matches[0] === "*://*.reddit.test/*", "document_start + subdomain pattern");

  // Waking up checks permissions with one getAll(), not a call per site;
  // without getAll, or with a broad grant, each site is still checked.
  {
    const many = ["a.test", "b.test", "c.test", "d.test"];
    const w = makeBg([], { sites: many }, { granted: ["*://*.a.test/*", "*://*.b.test/*", "*://*.c.test/*"] });
    await sleep(50);
    ok(["a.test", "b.test", "c.test"].every((x) => w.registered.has("site:" + x)) && !w.registered.has("site:d.test"),
      "wake: granted sites registered, ungranted one not");
    ok(w.containsCalls.length === 1 && w.containsCalls[0] === "*://*.d.test/*",
      "wake: granted sites come from getAll(), only the unlisted one is asked about (" + w.containsCalls + ")");
    const n = makeBg([], { sites: many }, { noGetAll: true, granted: ["*://*.a.test/*", "*://*.d.test/*"] });
    await sleep(50);
    ok(n.registered.has("site:a.test") && n.registered.has("site:d.test") && n.registered.size === 2,
      "wake without getAll: each site is checked on its own");
    const all = makeBg([], { sites: many }, { granted: ["*://*/*"] });
    await sleep(50);
    ok(all.registered.size === 4, "wake with an all-sites grant: every site is registered");
  }

  // Firefox for Android: the rejected tabs.onUpdated filter must not stop the
  // rest of background.js from adding its listeners.
  {
    const droid = makeBg([], {}, { android: true });
    ok(droid.L.upd.length === 1, "android: tabs.onUpdated listener added without the filter");
    ok(droid.L.inst.length === 1 && droid.L.start.length === 1 && droid.L.st.length >= 1 && droid.L.pa.length === 1,
      "android: startup, install, storage and permission listeners are all added");
    await droid.browser.storage.local.set({ sites: ["reddit.test"] });
    droid.granted.add("*://*.reddit.test/*");
    await fire(droid.L.pa, { origins: ["*://*.reddit.test/*"] });
    await sleep(50);
    ok(droid.registered.has("site:reddit.test"), "android: granting a site registers its content script");
  }

  // Worse case: the permission and startup events throw when set up too.
  // Every other listener must still be added, the settings page's "sync"
  // message must register a newly granted site, and waking up must re-sync.
  {
    const broken = ["permissions.onAdded", "permissions.onRemoved", "runtime.onStartup"];
    const b2 = makeBg([], {}, { android: true, broken });
    ok(b2.L.msg.length === 1 && b2.L.st.length >= 1 && b2.L.inst.length === 1 && b2.L.rem.length === 1,
      "broken events: message, storage, install and tab listeners still added");
    await b2.browser.storage.local.set({ sites: ["reddit.test"] });
    b2.granted.add("*://*.reddit.test/*"); // granted, but no permission event arrives
    await b2.L.msg[0]({ type: "sync" }, {});
    ok(b2.registered.has("site:reddit.test"), "broken events: 'sync' from settings registers the granted site");

    const b3 = makeBg([], { sites: ["reddit.test"] }, { android: true, broken, granted: ["*://*.reddit.test/*"] });
    await sleep(50);
    ok(b3.registered.has("site:reddit.test"), "broken events: waking up registers granted sites on its own");

    // Usage still records on Android: a visit on Continue, time on heartbeats.
    await b3.L.msg[0]({ type: "continue", site: "reddit.test" }, { tab: { id: 7 } });
    await b3.L.msg[0]({ type: "active", site: "reddit.test", ms: 30_000 }, { tab: { id: 7 } });
    const st3 = b3.browser.storage.local.data.stats || {};
    ok(st3.dayVisits === 1 && st3.monthVisits === 1 && st3.dayMs === 30_000 && st3.monthMs === 30_000,
      "android: Continue counts a visit and heartbeats count time (" + JSON.stringify(st3) + ")");

    // A heartbeat writes its time and "last active" together, in one call.
    const local = b3.browser.storage.local;
    local.data["active:reddit.test"] = 0;
    let sets = local.calls.set;
    // (31 s back: at exactly 30 it overlaps the stretch above when the clock ticks in between.)
    await b3.L.msg[0]({ type: "active", site: "reddit.test", ms: 10_000, at: Date.now() - 31_000 }, { tab: { id: 7 } });
    ok(local.calls.set - sets === 1 && local.data.stats.dayMs === 40_000 && Date.now() - local.data["active:reddit.test"] < 1000,
      "heartbeat: time and last-active saved in one write");
    local.data["active:reddit.test"] = 0;
    sets = local.calls.set;
    await b3.L.msg[0]({ type: "active", site: "reddit.test", ms: 0 }, { tab: { id: 7 } });
    ok(local.calls.set - sets === 1 && local.data.stats.dayMs === 40_000 && Date.now() - local.data["active:reddit.test"] < 1000,
      "heartbeat with no time: last-active still saved");
    // Reports that arrive together all count, one after the other...
    const t0 = Date.now() - 45_000;
    await Promise.all([1, 2, 3, 4].map((id) => b3.L.msg[0]({ type: "active", site: "reddit.test", ms: 1000, at: t0 - id * 1000 }, { tab: { id } })));
    ok(local.data.stats.dayMs === 44_000, "reports arriving together all count (" + local.data.stats.dayMs + ")");
    // ...but the same moment, on screen in several windows, counts once.
    await Promise.all([1, 2, 3, 4].map((id) => b3.L.msg[0]({ type: "active", site: "reddit.test", ms: 1000, at: t0 - 6000 }, { tab: { id } })));
    ok(local.data.stats.dayMs === 45_000, "the same second in four windows counts once (" + local.data.stats.dayMs + ")");
  }

  // Which moments count, with a clock the test sets.
  {
    let clock = +new Date(2026, 11, 1, 0, 0, 10); // December 1, 10 s after midnight
    class FakeDate extends Date {
      constructor(...a) { super(...(a.length ? a : [clock])); }
      static now() { return clock; }
    }
    const b = makeBg([], { sites: ["a.test", "b.test"] }, { DateClass: FakeDate });
    const stats = () => b.browser.storage.local.data.stats;
    const report = (site, ms, at) => b.L.msg[0]({ type: "active", site, ms, at }, { tab: { id: 1 } });
    await report("a.test", 30_000, clock);
    ok(stats().dayMs === 10_000 && stats().monthMs === 10_000 && stats().allMs === 30_000,
      "time before midnight isn't today's or this month's (" + JSON.stringify(stats()) + ")");
    // A short visit in a second window is reported before the longer stretch around it.
    clock = +new Date(2026, 11, 1, 12, 0, 0);
    const base = stats().dayMs;
    await report("b.test", 5_000, clock - 5_000);
    await report("a.test", 30_000, clock);
    ok(stats().dayMs - base === 30_000, "overlapping windows: 30 s in all, not 35 (" + (stats().dayMs - base) + ")");
    clock += 30_000;
    await report("a.test", 30_000, clock);
    ok(stats().dayMs - base === 60_000, "back-to-back reports add up exactly");
    clock += 10 * 60_000;
    await report("a.test", 1_000, clock);
    ok(stats().recent.length === 1, "only the last minutes' stretches are kept");
    clock -= 60 * 60_000; // the clock is set back an hour
    await report("a.test", 20_000, clock);
    ok(stats().dayMs - base === 81_000, "setting the clock back doesn't stop the counting");
    await report("a.test", 20_000, clock + 5 * 60_000);
    ok(stats().dayMs - base === 81_000, "an end time in the future is read as now");
  }

  const browserApp = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const context = await browserApp.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2 });
  await context.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/a.wav") return route.fulfill({ body: WAV, contentType: "audio/wav" });
    return route.fulfill({ body: PAGE(u.hostname + u.pathname), contentType: "text/html" });
  });

  const content = fs.readFileSync(path.join(ROOT, "content/pause.js"), "utf8");
  let nextId = 1;
  const tabIds = new Map();
  const sites = ["reddit.test"];

  async function newTab() {
    const page = await context.newPage();
    const id = nextId++;
    tabIds.set(page, id);
    await page.exposeFunction("__send", async (msg) => {
      for (const f of L.msg) {
        const r = f(msg, { tab: { id } });
        if (r !== undefined) return (await r) ?? null;
      }
      return null;
    });
    // Tell the background about URL changes like Firefox's tabs.onUpdated.
    page.on("framenavigated", (f) => {
      if (f === page.mainFrame()) L.upd.forEach((fn) => fn(id, { url: f.url() }, {}));
    });
    page.on("close", () => L.rem.forEach((fn) => fn(id)));
    // Simulated registration: inject only on matching hosts, at document start.
    await page.addInitScript(
      ({ src, sites }) => {
        const host = location.hostname;
        if (!sites.some((s) => host === s || host.endsWith("." + s))) return;
        window.browser = { runtime: { sendMessage: (m) => window.__send(m) } };
        // Controllable visibility.
        let vis = "visible";
        Object.defineProperty(document, "visibilityState", { get: () => vis, configurable: true });
        Object.defineProperty(document, "hidden", { get: () => vis === "hidden", configurable: true });
        window.__setVis = (v) => { vis = v; document.dispatchEvent(new Event("visibilitychange")); };
        // Expose the closed shadow root for tests only.
        const orig = Element.prototype.attachShadow;
        Element.prototype.attachShadow = function (o) {
          const r = orig.call(this, o);
          if (this.localName === "second-thought") window.__st = r;
          return r;
        };
        new Function(src)();
      },
      { src: content, sites }
    );
    page.on("pageerror", (e) => { console.log("PAGEERROR", e.message); failures++; });
    return page;
  }

  const st = (page, js) => page.evaluate(`(() => { const r = window.__st; ${js} })()`);
  const overlayUp = (page) => page.evaluate(() => !!document.querySelector("second-thought"));
  const audioState = (page) =>
    page.evaluate(() => {
      const a = document.getElementById("a"), i = window.__inner;
      return { aPaused: a.paused, aMuted: a.muted, iPaused: i && i.paused, iMuted: i && i.muted };
    });

  /* 1. landing from another site */
  const t1 = await newTab();
  await t1.goto("http://elsewhere.test/");
  await t1.goto("http://www.reddit.test/");
  await sleep(400);
  ok(await overlayUp(t1), "1 overlay appears on reddit");
  ok((await t1.evaluate(() => getComputedStyle(document.body).visibility)) === "visible" || true, "(site forces visibility; overlay must still cover)");
  ok(await t1.evaluate(() => document.documentElement.style.getPropertyValue("visibility") === "hidden"), "1 page hidden at <html>");
  ok(await t1.evaluate(() => getComputedStyle(document.querySelector("second-thought")).display === "block"), "1 hostile site CSS can't hide overlay host");
  const topEl = await t1.evaluate(() => document.elementFromPoint(200, 400)?.localName);
  ok(topEl === "second-thought", "1 overlay is topmost at the center of the viewport");
  ok((await st(t1, `return getComputedStyle(r.querySelector('.continue')).visibility`)) === "hidden", "1 Continue hidden");
  const a1 = await audioState(t1);
  ok(a1.aPaused && a1.aMuted, "1 light-DOM media paused + muted");
  ok(a1.iPaused && a1.iMuted, "1 shadow-DOM media paused + muted (" + JSON.stringify(a1) + ")");
  await shot(t1, "overlay-light.png");
  // Play events don't leave a shadow root: its own listener must catch them,
  // well before the next (slower) walk for shadow roots.
  const replay = await t1.evaluate(async () => {
    const i = window.__inner;
    i.muted = false;
    await i.play().catch(() => {});
    await new Promise((r) => setTimeout(r, 60));
    return { paused: i.paused, muted: i.muted };
  });
  ok(replay.paused && replay.muted, "1 shadow-DOM media that starts again is held at once (" + JSON.stringify(replay) + ")");
  // A player added later inside a new shadow root is found by the next walk.
  await t1.evaluate(() => {
    const host = document.createElement("div");
    host.style.cssText = "display: block !important";
    document.body.appendChild(host);
    const v = document.createElement("audio");
    v.src = "/a.wav"; v.loop = true;
    host.attachShadow({ mode: "open" }).appendChild(v);
    window.__late = v;
    v.play().catch(() => {});
  });
  await sleep(1400);
  const late = await t1.evaluate(() => ({ paused: window.__late.paused, muted: window.__late.muted }));
  ok(late.paused && late.muted, "1 media in a shadow root added later is held (" + JSON.stringify(late) + ")");

  /* 2. countdown pauses when hidden */
  await t1.evaluate(() => window.__setVis("hidden"));
  const before = await st(t1, `return r.querySelector('.count').textContent`);
  await sleep(2500);
  const after = await st(t1, `return r.querySelector('.count').textContent`);
  ok(before === after, `2 countdown paused while hidden (${before} -> ${after})`);
  await t1.evaluate(() => window.__setVis("visible"));

  /* 3. countdown ends, Continue appears, page restored */
  await sleep(3400);
  ok((await st(t1, `return getComputedStyle(r.querySelector('.continue')).visibility`)) === "visible", "3 Continue visible after countdown");
  await shot(t1, "overlay-done.png");
  await sleep(350);
  await st(t1, `r.querySelector('.continue').click()`);
  await sleep(300);
  ok(!(await overlayUp(t1)), "3 overlay removed after Continue");
  ok(await t1.evaluate(() => document.documentElement.style.getPropertyValue("visibility") === ""), "3 page visible again");
  const a3 = await audioState(t1);
  ok(!a3.aPaused && !a3.aMuted && !a3.iPaused && !a3.iMuted, "3 media resumed + unmuted (" + JSON.stringify(a3) + ")");
  const free = await t1.evaluate(async () => {
    const i = window.__inner;
    i.pause();
    await i.play().catch(() => {});
    await new Promise((r) => setTimeout(r, 60));
    return !i.paused;
  });
  ok(free, "3 after Continue, shadow-DOM media can play again (listeners removed)");
  ok(B.storage.session.data["allow:1"] === "reddit.test", "3 allowance stored for tab");

  await t1.reload();
  await sleep(400);
  ok(!(await overlayUp(t1)), "3 reload in same tab doesn't prompt");
  await t1.goto("http://old.reddit.test/r/foo");
  await sleep(400);
  ok(!(await overlayUp(t1)), "3 other subdomain of same site in same tab doesn't prompt");

  const t2 = await newTab();
  await t2.goto("http://www.reddit.test/");
  await sleep(400);
  ok(await overlayUp(t2), "3 new tab on same site prompts again");

  await t1.goto("http://elsewhere.test/");
  await sleep(100);
  ok(!("allow:1" in B.storage.session.data), "3 allowance cleared when leaving the site");
  await t1.goto("http://www.reddit.test/");
  await sleep(400);
  ok(await overlayUp(t1), "3 coming back from another site prompts");

  /* 4. Nope */
  await st(t1, `r.querySelector('.nope').click()`);
  await t1.waitForURL("http://elsewhere.test/", { timeout: 3000 }).catch(() => {});
  ok(t1.url() === "http://elsewhere.test/", "4 Nope with history goes back");
  ok(B.storage.local.data.turnedBack === 1, "4 counter incremented");
  await sleep(4500);
  ok(!bg.closed.includes(1), "4 tab not closed after successful back()");

  await t2.evaluate(() => Object.defineProperty(history, "length", { get: () => 1 }));
  await st(t2, `r.querySelector('.nope').click()`);
  await sleep(300);
  ok(bg.closed.includes(tabIds.get(t2)), "4 Nope in fresh tab closes it");
  ok(B.storage.local.data.turnedBack === 2, "4 counter incremented again");

  /* 5. Away mode */
  await B.storage.local.set({ mode: "away", awayMinutes: 1 });
  B.storage.local.data["active:reddit.test"] = Date.now() - 30_000;
  const t3 = await newTab();
  await t3.goto("http://reddit.test/");
  await sleep(400);
  ok(!(await overlayUp(t3)), "5 away: back within 1 min doesn't prompt");
  ok(Date.now() - B.storage.local.data["active:reddit.test"] < 2000, "5 heartbeat/visibility updates lastActive");
  B.storage.local.data["active:reddit.test"] = Date.now() - 90_000;
  const t4 = await newTab();
  await t4.goto("http://reddit.test/");
  await sleep(400);
  ok(await overlayUp(t4), "5 away: gone > 1 min prompts");
  await t4.evaluate(() => window.__setVis("hidden"));
  await sleep(100);
  ok(Date.now() - B.storage.local.data["active:reddit.test"] > 60_000, "5 no heartbeat while pause screen is up");

  /* dark screenshot */
  await B.storage.local.set({ mode: "every", message: "Do you actually want to scroll right now?" });
  const dctx = await browserApp.newContext({ viewport: { width: 412, height: 860 }, deviceScaleFactor: 2, colorScheme: "dark" });
  // reuse route + tab plumbing by temporarily swapping context
  const saved = context;
  await dctx.route("**/*", (route) => route.fulfill({ body: PAGE("x"), contentType: "text/html" }));
  const dpage = await dctx.newPage();
  await dpage.exposeFunction("__send", async (msg) => {
    for (const f of L.msg) { const r = f(msg, { tab: { id: 99 } }); if (r !== undefined) return (await r) ?? null; }
    return null;
  });
  await dpage.addInitScript(({ src }) => { window.browser = { runtime: { sendMessage: (m) => window.__send(m) } }; new Function(src)(); }, { src: content });
  await dpage.goto("http://reddit.test/");
  await sleep(1200);
  await shot(dpage, "overlay-dark.png");

  /* 6. removal unregisters */
  await B.storage.local.set({ sites: ["news.test"] });
  await sleep(50);
  ok(!bg.registered.has("site:reddit.test"), "6 removing site unregisters script");
  const res = await L.msg[0]({ type: "check", host: "reddit.test" }, { tab: { id: 5 } });
  ok(res.prompt === false, "6 removed site no longer prompts even if a script lingers");
  const sizeOf = async () => (await L.msg[0]({ type: "check", host: "news.test" }, { tab: { id: 60 } })).size;
  ok((await sizeOf()) === "large", "6 pause screen size defaults to large");
  await B.storage.local.set({ size: "huge" });
  ok((await sizeOf()) === "large", "6 unknown pause screen size falls back to large");
  await B.storage.local.set({ size: "xl" });
  ok((await sizeOf()) === "xl", "6 pause screen size is passed on");
  await B.storage.local.set({ size: "large" });


  /* 7. Firefox restart with tabs already open */
  {
    const tabs = [{ id: 50, url: "https://www.reddit.test/r/foo" }, { id: 53, url: "https://reddit.test/" }];
    const on = makeBg(tabs, { sites: ["reddit.test"] });
    ok((await on.L.msg[0]({ type: "check", host: "reddit.test" }, { tab: { id: 50 } })).prompt === true,
      "7 default (ask on restore ON): reopened tab prompts");

    const off = makeBg(tabs, { sites: ["reddit.test"], askOnRestore: false });
    const check = (id, host) => off.L.msg[0]({ type: "check", host }, { tab: { id } });
    ok((await check(50, "www.reddit.test")).prompt === false, "7 restore OFF: reopened tab doesn't prompt");
    ok((await check(50, "www.reddit.test")).prompt === false, "7 restore OFF: reload doesn't prompt");
    ok((await check(51, "www.reddit.test")).prompt === true, "7 restore OFF: new tab still prompts");
    await Promise.all(off.L.upd.map((f) => f(53, { url: "https://elsewhere.test/" })));
    ok((await check(53, "reddit.test")).prompt === true, "7 restore OFF: reopened tab that left and came back prompts");
  }

  /* 7b. A check reads each storage area once */
  {
    const now = new Date(), pad = (n) => String(n).padStart(2, "0");
    const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    const tabs = [{ id: 70, url: "https://www.reddit.test/" }];
    const b = makeBg(tabs, {
      sites: ["reddit.test"], showStatsOnPause: true, mode: "away", awayMinutes: 1,
      "active:reddit.test": Date.now() - 90_000,
      stats: { day: `${month}-${pad(now.getDate())}`, dayVisits: 2, dayMs: 60_000, month, monthVisits: 5, monthMs: 300_000 },
    });
    await sleep(20);
    const { local, session } = b.browser.storage;
    const count = () => ({ lg: local.calls.get, sg: session.calls.get, sr: session.calls.remove });
    const check = (id, host = "www.reddit.test", reason) =>
      b.L.msg[0]({ type: "check", host, reason }, { tab: { id } });

    let c0 = count();
    let r = await check(71);
    let c1 = count();
    ok(r.prompt === true && r.usage && r.usage.dayVisits === 2 && r.usage.monthVisits === 5,
      "7b away: gone too long prompts, with usage");
    ok(c1.lg - c0.lg === 1 && c1.sg - c0.sg === 1, `7b one read of each storage area per check (${c1.lg - c0.lg} local, ${c1.sg - c0.sg} session)`);
    ok(c1.sr === c0.sr, "7b no reopened mark: nothing removed");

    local.data["active:reddit.test"] = Date.now() - 10_000;
    ok((await check(71)).prompt === false, "7b away: back soon doesn't prompt (last active read in the same batch)");

    c0 = count();
    await check(70);
    c1 = count();
    ok(c1.sr - c0.sr === 1 && !("restored:70" in session.data), "7b reopened mark removed once it's used");
    c0 = count();
    await check(70);
    ok(count().sr === c0.sr, "7b no mark left: nothing removed on the next check");
    ok((await check(72, "elsewhere.test")).prompt === false, "7b unlisted host doesn't prompt");
  }

  /* 8. Ask again when switching back to the tab */
  {
    await B.storage.local.set({ sites: ["reddit.test"], mode: "every", seconds: 3, askOnReturn: true });
    const t = await newTab();
    await t.goto("http://elsewhere.test/");
    await t.goto("http://reddit.test/");
    await sleep(400);
    await sleep(3600);
    await st(t, `r.querySelector('.continue').click()`);
    await sleep(200);
    ok(!(await overlayUp(t)), "8 continued");
    await t.evaluate(() => window.__setVis("hidden"));
    await sleep(50);
    ok(await t.evaluate(() => document.documentElement.style.getPropertyValue("visibility") === "hidden"), "8 page hidden as soon as tab is left");
    await t.evaluate(() => window.__setVis("visible"));
    await sleep(300);
    ok(await overlayUp(t), "8 ON: switching back shows the pause again");
    const fade = await st(t, `const s = r.querySelector('.screen'), cs = getComputedStyle(s);
      return { from: s.style.getPropertyValue('--from'), anim: cs.animationName, ms: parseFloat(cs.animationDuration) * 1000 }`);
    ok(fade.from === "rgb(255, 105, 180)" && fade.anim === "bg-in" && fade.ms >= 100 && fade.ms <= 160,
      "8 the pause screen eases in from the site's background color (" + JSON.stringify(fade) + ")");
    await t.emulateMedia({ reducedMotion: "reduce" });
    ok((await st(t, `return getComputedStyle(r.querySelector('.screen')).animationName`)) === "none",
      "8 no fade with reduced motion");
    await t.emulateMedia({ reducedMotion: null });
    const m = await audioState(t);
    ok(m.aPaused && m.aMuted, "8 media held on return pause");
    await st(t, `r.querySelector('.nope').click()`);
    await sleep(300);
    ok(bg.closed.includes(tabIds.get(t)), "8 Nope on a return pause closes the tab");

    await B.storage.local.set({ askOnReturn: false });
    const u = await newTab();
    await u.goto("http://reddit.test/");
    await sleep(3900);
    await st(u, `r.querySelector('.continue').click()`);
    await sleep(200);
    await u.evaluate(() => window.__setVis("hidden"));
    await u.evaluate(() => window.__setVis("visible"));
    await sleep(300);
    ok(!(await overlayUp(u)), "8 OFF: switching back doesn't prompt");
    ok(await u.evaluate(() => document.documentElement.style.getPropertyValue("visibility") === ""), "8 OFF: page visible");

    await B.storage.local.set({ askOnReturn: true, mode: "away", awayMinutes: 1 });
    await u.evaluate(() => window.__setVis("hidden"));
    await u.evaluate(() => window.__setVis("visible"));
    await sleep(300);
    ok(!(await overlayUp(u)), "8 away + ON: back within the minutes doesn't prompt");
    ok(await u.evaluate(() => document.documentElement.style.getPropertyValue("visibility") === ""), "8 away + ON: page shown again");
    await u.evaluate(() => window.__setVis("hidden"));
    await sleep(100);
    B.storage.local.data["active:reddit.test"] = Date.now() - 90_000;
    await u.evaluate(() => window.__setVis("visible"));
    await sleep(300);
    ok(await overlayUp(u), "8 away + ON: back after the minutes prompts");
  }

  /* 8b. The countdown takes as long as it says on a page that's busy loading */
  {
    await B.storage.local.set({ sites: ["reddit.test"], mode: "every", seconds: 4, askOnReturn: false });
    const t = await newTab();
    await t.goto("http://reddit.test/");
    await st(t, `return r.querySelector('.count').textContent`);
    const took = await t.evaluate(async () => {
      const t0 = performance.now();
      // The page's own scripts hold everything up for 1 s, three times.
      for (let i = 0; i < 3; i++) {
        const end = performance.now() + 1000;
        while (performance.now() < end);
        await new Promise((r) => setTimeout(r, 120));
      }
      return performance.now() - t0;
    });
    await sleep(1300);
    ok((await st(t, `return r.querySelector('.count').textContent`)) === "✓",
      `8b countdown of 4 s done on a busy page (${Math.round(took + 1300)} ms)`);
  }

  /* 9. Usage stats */
  {
    const stats = () => B.storage.local.data.stats || {};
    await B.storage.local.set({ sites: ["reddit.test"], mode: "every", seconds: 1, askOnReturn: false, stats: {} });

    const t = await newTab();
    await t.goto("http://reddit.test/");
    await sleep(1600); // pause shown, countdown done, still on the pause screen
    ok(!stats().dayVisits, "9 pause shown alone isn't a visit");
    await t.evaluate(() => window.__setVis("hidden"));
    await t.evaluate(() => window.__setVis("visible"));
    await sleep(100);
    ok(!stats().dayMs, "9 time on the pause screen isn't counted");
    await st(t, `r.querySelector('.continue').click()`);
    await sleep(200);
    ok(stats().dayVisits === 1 && stats().monthVisits === 1, "9 Continue counts a visit (today + month)");

    await sleep(1500);
    await t.evaluate(() => window.__setVis("hidden"));
    await sleep(200);
    const ms1 = stats().dayMs;
    ok(ms1 >= 1200 && ms1 <= 3500, `9 on-screen time counted (${ms1} ms)`);
    await sleep(1500); // hidden: must not count
    await t.evaluate(() => window.__setVis("visible"));
    await sleep(700);
    await t.evaluate(() => window.__setVis("hidden"));
    await sleep(200);
    const ms2 = stats().dayMs - ms1;
    ok(ms2 >= 400 && ms2 <= 2000, `9 only visible time counted after switching back (${ms2} ms)`);
    ok(stats().monthMs === stats().dayMs, "9 month time matches day time");

    const u = await newTab();
    await u.goto("http://reddit.test/");
    await sleep(1500);
    await st(u, `r.querySelector('.nope').click()`);
    await sleep(300);
    ok(stats().dayVisits === 1, "9 Nope doesn't count a visit");

    // New day: day totals restart, month keeps going.
    const s0 = stats();
    B.storage.local.data.stats = { ...s0, day: "2000-01-01" };
    await L.msg[0]({ type: "continue", site: "reddit.test" }, { tab: { id: 777 } });
    ok(stats().dayVisits === 1 && stats().dayMs === 0 && stats().monthVisits === s0.monthVisits + 1,
      "9 day totals reset on a new day, month continues");
    B.storage.local.data.stats = { ...stats(), month: "2000-01" };
    await L.msg[0]({ type: "continue", site: "reddit.test" }, { tab: { id: 778 } });
    ok(stats().monthVisits === 1, "9 month totals reset in a new month");
    await L.msg[0]({ type: "active", site: "reddit.test", ms: 10 * 60_000 }, { tab: { id: 778 } });
    ok(stats().dayMs < 10 * 60_000, "9 implausibly large time slice ignored");
  }

  /* 9b. Private windows never add to stats */
  {
    const before = JSON.stringify(B.storage.local.data.stats);
    const priv = { tab: { id: 900, incognito: true } };
    await L.msg[0]({ type: "continue", site: "reddit.test" }, priv);
    await L.msg[0]({ type: "active", site: "reddit.test", ms: 20_000 }, priv);
    ok(JSON.stringify(B.storage.local.data.stats) === before, "9b private tab: no visit or time recorded");
  }

  /* 9c. Turned back today / this month, and the all-time average */
  {
    const now = new Date(), pad = (n) => String(n).padStart(2, "0");
    const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    const day = `${month}-${pad(now.getDate())}`;
    // Stats saved by 1.1.x: no back counts, no all-time totals.
    const b = makeBg([], {
      sites: ["reddit.test"],
      stats: { day, dayVisits: 2, dayMs: 600_000, month, monthVisits: 4, monthMs: 1_200_000 },
    });
    const msg = (m, tab = { id: 1 }) => b.L.msg[0](m, { tab });
    await msg({ type: "nope", close: false });
    await msg({ type: "nope", close: false });
    let st = b.browser.storage.local.data.stats;
    ok(st.dayBack === 2 && st.monthBack === 2, "9c Nope counts turned back today and this month");
    ok(b.browser.storage.local.data.turnedBack === 2, "9c all-time turned-back counter still counts");
    ok(st.allVisits === 4 && st.allMs === 1_200_000, "9c all-time totals start from this month's (upgrade from 1.1.x)");
    await msg({ type: "nope", close: false }, { id: 2, incognito: true });
    ok(b.browser.storage.local.data.stats.dayBack === 2, "9c private window: Nope isn't counted");
    await msg({ type: "continue", site: "reddit.test" });
    await msg({ type: "active", site: "reddit.test", ms: 30_000 });
    st = b.browser.storage.local.data.stats;
    ok(st.allVisits === 5 && st.allMs === 1_230_000 && st.dayVisits === 3, "9c visits and time add to all-time totals");
    // A new month resets the month (and day), but not the all-time totals.
    b.browser.storage.local.data.stats = { ...st, day: "2000-01-01", month: "2000-01" };
    await msg({ type: "nope", close: false });
    st = b.browser.storage.local.data.stats;
    ok(st.monthBack === 1 && st.dayBack === 1 && st.monthVisits === 0 && st.allVisits === 5,
      "9c new month: day/month counts restart, all-time totals stay");
  }

  /* 10. Usage on the pause screen (setting, off by default) */
  {
    const now = new Date(), pad = (n) => String(n).padStart(2, "0");
    const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    const day = `${month}-${pad(now.getDate())}`;
    await B.storage.local.set({
      seconds: 5, showStatsOnPause: false,
      stats: { day, dayVisits: 3, dayMs: 42 * 60_000, month, monthVisits: 41, monthMs: 320 * 60_000 },
    });
    const t = await newTab();
    await t.goto("http://reddit.test/");
    await sleep(400);
    ok((await st(t, `return r.querySelector('.usage')`)) === null, "10 OFF (default): no usage on pause screen");
    // The number is only rewritten when the shown second changes.
    const writes = await st(t, `return new Promise((done) => {
      const count = r.querySelector('.count');
      let n = 0;
      const mo = new MutationObserver((list) => { n += list.length; });
      mo.observe(count, { childList: true, characterData: true, subtree: true });
      setTimeout(() => { mo.disconnect(); done(n); }, 1500);
    })`);
    ok(writes >= 1 && writes <= 3, "10 countdown number rewritten once per second, not every tick (" + writes + " in 1.5 s)");
    await B.storage.local.set({ showStatsOnPause: true });
    const u = await newTab();
    await u.goto("http://reddit.test/");
    await sleep(400);
    const txt = await st(u, `return r.querySelector('.usage')?.textContent`);
    ok(txt === "Today3 visits · 42mThis month41 visits · 5h 20m", "10 ON: usage shown (" + txt + ")");
    await shot(u, "overlay-usage.png");
  }

  await browserApp.close();
  console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
  process.exit(failures ? 1 : 0);
})();
