// Settings page tests: the real options/options.html + options.js in
// Chromium, with a fake browser.storage / browser.permissions. Run with
// `npm test`.
//
// Set SCREENSHOT_DIR=some/dir to also save light/dark screenshots.
const path = require("path");
const { chromium } = require("playwright");

const PAGE_URL = "file://" + path.resolve(__dirname, "../options/options.html");
const OUT = process.env.SCREENSHOT_DIR;
let failures = 0;
const ok = (cond, name) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond) failures++;
};

// Runs in the page before options.js.
const mock = ({ granted0, registered0 = [], syncBroken = false }) => {
  const now = new Date(), pad = (n) => String(n).padStart(2, "0");
  const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`, day = `${month}-${pad(now.getDate())}`;
  const data = {
    sites: ["reddit.com", "youtube.com"], seconds: 10, mode: "every", awayMinutes: 15, turnedBack: 7,
    stats: { day, dayVisits: 3, dayMs: 42 * 60_000, dayBack: 2, month, monthVisits: 41, monthMs: 320 * 60_000, monthBack: 10, allVisits: 41, allMs: 320 * 60_000 },
  };
  const granted = new Set(granted0);
  // Sites whose pause script is registered. The background registers a
  // granted site when it gets the "sync" message, unless window.__syncBroken.
  const registered = new Set(registered0);
  window.__syncBroken = syncBroken;
  const L = { st: [], pa: [], pr: [] };
  const ev = (a) => ({ addListener: (f) => a.push(f) });
  window.__data = data;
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
      async contains({ origins }) { (window.__asked = window.__asked || []).push(...origins); return origins.every((o) => granted.has(o) || granted.has("*://*/*")); },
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
};

// Runs in the page before options.js: records what the site list showed at
// any moment while the page was loading.
const watchFirstDraw = () => {
  const seen = (window.__seen = { redditNeedsPermission: false, emptyShown: false, firstListSize: null });
  new MutationObserver(() => {
    const list = document.getElementById("site-list");
    const empty = document.getElementById("sites-empty");
    if (empty && !empty.hidden && empty.isConnected && list && list.children.length === 0 && window.__data.sites.length) {
      // Only counts once the page is drawn (the <p> is parsed hidden).
      seen.emptyShown = true;
    }
    if (list && list.children.length && seen.firstListSize === null) seen.firstListSize = list.children.length;
    for (const li of (list && list.children) || []) {
      if (li.textContent.includes("reddit.com") && li.textContent.includes("Needs permission")) seen.redditNeedsPermission = true;
    }
  }).observe(document, { childList: true, subtree: true, attributes: true });
};

(async () => {
  console.log("# settings page");
  const browser = await chromium.launch();
  for (const colorScheme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 820 }, deviceScaleFactor: 2, colorScheme });
    const p = await ctx.newPage();
    p.on("pageerror", (e) => ok(false, `no page errors (${e.message})`));
    await p.addInitScript(mock, { granted0: ["*://*.reddit.com/*"], registered0: ["reddit.com"] });
    await p.addInitScript(watchFirstDraw);
    await p.goto(PAGE_URL);
    await p.waitForTimeout(300);
    const data = () => p.evaluate(() => window.__data);

    if (colorScheme === "light") {
      // First draw: no flicker while settings and permissions load.
      const seen = await p.evaluate(() => window.__seen);
      ok(!seen.redditNeedsPermission, "a granted site never flashes 'Needs permission' while loading");
      ok(!seen.emptyShown, "the empty-list text never flashes when sites exist");
      ok(seen.firstListSize === 2, "the whole list appears at once (first draw had " + seen.firstListSize + " rows)");
      ok(!(await p.evaluate(() => window.__asked || [])).includes("*://*.reddit.com/*"),
        "a granted site's permission comes from getAll(), not a call of its own");
      // Sites
      ok(await p.isVisible("text=Needs permission"), "site without permission shows 'needs permission'");
      const row = (site) => p.locator("#site-list li", { hasText: site });
      ok((await row("reddit.com").locator(".status.active").textContent()) === "Active", "a granted, registered site shows Active");
      ok((await row("youtube.com").locator(".status").count()) === 0, "a site without permission doesn't show Active");
      await p.fill("#site-input", "https://www.Instagram.com/explore/");
      await p.press("#site-input", "Enter");
      await p.waitForTimeout(100);
      ok((await data()).sites.includes("instagram.com"), "loose URL is normalized to instagram.com");
      await p.locator("#site-list li", { hasText: "instagram.com" }).locator(".status.active").waitFor({ timeout: 3000 });
      ok(true, "a newly added site becomes Active once the background registers it");
      await p.fill("#site-input", "old.reddit.com");
      await p.press("#site-input", "Enter");
      ok((await p.textContent("#site-error")).includes("covered by reddit.com"), "subdomain of a listed site is rejected");
      await p.fill("#site-input", "notasite");
      await p.press("#site-input", "Enter");
      ok((await p.textContent("#site-error")).includes("doesn't look like a site"), "invalid input shows an error");
      await p.fill("#site-input", "");

      // Wait time
      await p.click("[data-seconds='30']");
      await p.waitForTimeout(50);
      ok((await data()).seconds === 30, "preset wait time saves");
      await p.click("#custom-toggle");
      await p.waitForTimeout(50);
      ok(await p.isVisible("#custom-seconds"), "Custom reveals the seconds field");
      await p.fill("#custom-seconds", "45");
      await p.waitForTimeout(700);
      ok((await data()).seconds === 45, "custom wait time saves");
      await p.click("main h1");
      await p.click("[data-seconds='10']");
      await p.waitForTimeout(100);
      ok(!(await p.isVisible("#custom-seconds")) && (await data()).seconds === 10, "preset hides the custom field");

      // Pause screen size
      ok((await p.getAttribute("[data-size-choice='large']", "aria-pressed")) === "true", "size defaults to Large");
      await p.click("[data-size-choice='small']");
      await p.waitForTimeout(50);
      ok((await data()).size === "small" &&
        (await p.getAttribute("[data-size-choice='small']", "aria-pressed")) === "true", "pause screen size saves");
      await p.click("[data-size-choice='large']");
      await p.waitForTimeout(50);

      // Message
      ok((await p.$$eval("#message-choice option", (o) => o.length)) === 6, "five message presets + 'Write my own'");
      await p.selectOption("#message-choice", "2");
      await p.waitForTimeout(50);
      ok((await data()).message === "Will future you be glad you did this?", "preset message saves");
      await p.selectOption("#message-choice", "custom");
      await p.waitForTimeout(50);
      ok(await p.isVisible("#message"), "'Write my own' reveals the text field");
      await p.fill("#message", "Reddit again? Really?");
      await p.waitForTimeout(700);
      ok((await data()).message === "Reddit again? Really?", "custom message saves");
      await p.click("main h1");
      await p.selectOption("#message-choice", "0");
      await p.waitForTimeout(50);

      // When to ask
      await p.click("#away-minutes", { force: true });
      await p.waitForTimeout(50);
      ok((await data()).mode === "away" && (await p.isEnabled("#away-minutes")), "tapping the minutes field selects away mode");
      await p.fill("#away-minutes", "1");
      await p.waitForTimeout(700);
      ok((await data()).awayMinutes === 1, "away minutes save");
      await p.click("input[value=every]");
      for (const [id, key] of [["#ask-return", "askOnReturn"], ["#show-stats", "showStatsOnPause"]]) {
        await p.click(id);
        await p.waitForTimeout(50);
        ok((await data())[key] === true, `${key} switch saves`);
        await p.click(id);
        await p.waitForTimeout(50);
      }

      // Usage
      ok((await p.textContent("#time-month")) === "5h 20m", "usage tiles show this month's time");
      ok((await p.textContent("#back-day")) === "2" && (await p.textContent("#back-month")) === "10",
        "usage tiles show turned back today and this month");
      // Average visit = 320m / 41 ≈ 7.8m, so 2 × ≈ 15m and 10 × ≈ 1h 18m.
      ok((await p.textContent("#saved-day")) === "15m" && (await p.textContent("#saved-month")) === "1h 18m",
        "time saved = turned back × average visit");
      ok((await p.textContent("#saved-note")).includes("average visit (7m)"), "note explains the estimate");
      await p.evaluate(() => browser.storage.local.set({ stats: { ...window.__data.stats, dayVisits: 4 } }));
      ok((await p.textContent("#visits-day")) === "4", "usage tiles update live");
    }

    if (OUT) {
      await p.waitForTimeout(2000); // let the "Saved" toast fade
      await p.screenshot({ path: path.join(OUT, `settings-${colorScheme}.png`), fullPage: true });
    }
    await ctx.close();
  }
  // Granted but not registered, and the background can't fix it: the row says
  // so and offers a fix; once the background works again, tapping it works.
  {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 820 } });
    const p = await ctx.newPage();
    p.on("pageerror", (e) => ok(false, `no page errors (${e.message})`));
    await p.addInitScript(mock, {
      granted0: ["*://*.reddit.com/*", "*://*.youtube.com/*"],
      registered0: ["reddit.com"],
      syncBroken: true,
    });
    await p.goto(PAGE_URL);
    const yt = p.locator("#site-list li", { hasText: "youtube.com" });
    await yt.locator(".grant").waitFor({ timeout: 3000 });
    ok((await yt.locator(".grant").textContent()) === "Not active · tap to fix", "granted but unregistered: 'Not active · tap to fix'");
    ok((await p.locator("#site-list li", { hasText: "reddit.com" }).locator(".status.active").count()) === 1, "other sites still show Active");
    await yt.locator(".grant").click();
    await p.waitForTimeout(200);
    ok((await yt.locator(".grant").count()) === 1, "still broken: the fix button stays");
    await p.evaluate(() => { window.__syncBroken = false; });
    await yt.locator(".grant").click();
    await yt.locator(".status.active").waitFor({ timeout: 3000 });
    ok(true, "tapping the fix button activates the site once the background works");
    await ctx.close();
  }

  // No scripting API at all (can't tell): granted sites just show Active.
  {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 820 } });
    const p = await ctx.newPage();
    await p.addInitScript(mock, { granted0: ["*://*.reddit.com/*", "*://*.youtube.com/*"] });
    await p.addInitScript(() => { delete window.browser.scripting; });
    await p.goto(PAGE_URL);
    await p.locator("#site-list li", { hasText: "youtube.com" }).locator(".status.active").waitFor({ timeout: 3000 });
    ok(true, "when registration can't be checked, granted sites show Active instead of an alarm");
    await ctx.close();
  }

  // No permissions.getAll(), or a broad grant that covers every site: each
  // site is then checked on its own, and granted sites still show Active.
  for (const [name, opts, init] of [
    ["without getAll", { granted0: ["*://*.reddit.com/*", "*://*.youtube.com/*"], registered0: ["reddit.com", "youtube.com"] },
      () => { delete window.browser.permissions.getAll; }],
    ["with an all-sites grant", { granted0: ["*://*/*"], registered0: ["reddit.com", "youtube.com"] }, () => {}],
  ]) {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 820 } });
    const p = await ctx.newPage();
    p.on("pageerror", (e) => ok(false, `no page errors (${e.message})`));
    await p.addInitScript(mock, opts);
    await p.addInitScript(init);
    await p.addInitScript(watchFirstDraw);
    await p.goto(PAGE_URL);
    await p.locator("#site-list li", { hasText: "youtube.com" }).locator(".status.active").waitFor({ timeout: 3000 });
    ok((await p.locator("#site-list .status.active").count()) === 2, `${name}: granted sites show Active`);
    ok(!(await p.evaluate(() => window.__seen.redditNeedsPermission)), `${name}: no 'Needs permission' flash`);
    await ctx.close();
  }

  // An empty list shows the hint and focuses the field.
  {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 820 } });
    const p = await ctx.newPage();
    await p.addInitScript(mock, { granted0: [] });
    await p.addInitScript(() => { window.__data.sites = []; });
    await p.goto(PAGE_URL);
    await p.waitForTimeout(200);
    ok(await p.isVisible("#sites-empty"), "no sites: the empty-list hint shows");
    ok(await p.evaluate(() => document.activeElement.id === "site-input"), "no sites: the site field is focused");
    await ctx.close();
  }

  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
  process.exit(failures ? 1 : 0);
})();
