// Store screenshots, all at Galaxy S26 Ultra size: 1440x3120 pixels, laid out
// like Firefox on that phone (384x832 CSS px at 3.75x). Uses the real pause
// screen and settings page with sample data.
//
//   npm run screenshots            # writes into store/
//   node tools/store-screenshots.js some/folder
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..");
const OUT = path.resolve(process.argv[2] || path.join(ROOT, "store"));
const PHONE = { viewport: { width: 384, height: 832 }, deviceScaleFactor: 3.75, isMobile: true, hasTouch: true };
const PAUSE_SRC = fs.readFileSync(path.join(ROOT, "content/pause.js"), "utf8");

const USAGE = {
  dayVisits: 3, dayMs: 24 * 60_000, dayBack: 4,
  monthVisits: 41, monthMs: 372 * 60_000, monthBack: 37,
  allVisits: 41, allMs: 372 * 60_000,
};

// Runs in the settings page before options.js.
function settingsMock(usage) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const month = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const day = `${month}-${pad(now.getDate())}`;
  const data = {
    sites: ["reddit.com", "youtube.com", "instagram.com"],
    seconds: 10, mode: "every", awayMinutes: 15, message: "Is this really needed?",
    askOnRestore: true, askOnReturn: false, showStatsOnPause: true, theme: "auto", turnedBack: 52,
    stats: { day, month, ...usage },
  };
  const ev = () => ({ addListener() {} });
  window.browser = {
    storage: {
      local: {
        async get(k) { return Object.fromEntries(Object.entries(k).map(([x, d]) => [x, x in data ? data[x] : d])); },
        async set() {},
        async remove() {},
      },
      onChanged: ev(),
    },
    permissions: {
      async contains() { return true; }, async request() { return true; }, async remove() { return true; },
      onAdded: ev(), onRemoved: ev(),
    },
    // Every site's pause script is registered, so each row shows "Active".
    scripting: { async getRegisteredContentScripts() { return data.sites.map((site) => ({ id: "site:" + site })); } },
    runtime: { async sendMessage() {} },
  };
}

// Runs in the "site" page before pause.js.
function pauseMock({ src, usage }) {
  window.browser = {
    runtime: {
      sendMessage: async (m) =>
        m.type === "check"
          ? { prompt: true, site: "reddit.com", seconds: 10, message: "Is this really needed?", theme: "auto", usage }
          : null,
    },
  };
  new Function(src)();
}

async function pauseShot(browser, file, { colorScheme, usage = null, waitMs }) {
  const ctx = await browser.newContext({ ...PHONE, colorScheme });
  await ctx.route("**/*", (r) => r.fulfill({ body: '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>reddit</title><h1>feed</h1>', contentType: "text/html" }));
  const page = await ctx.newPage();
  await page.addInitScript(pauseMock, { src: PAUSE_SRC, usage });
  await page.goto("https://www.reddit.com/");
  await page.waitForTimeout(waitMs);
  await page.screenshot({ path: path.join(OUT, file) });
  await ctx.close();
  console.log("wrote", file);
}

async function settingsShot(browser, file, { colorScheme, scrollToBottom = false }) {
  const ctx = await browser.newContext({ ...PHONE, colorScheme });
  const page = await ctx.newPage();
  await page.addInitScript(settingsMock, USAGE);
  await page.goto("file://" + path.join(ROOT, "options/options.html"));
  await page.waitForTimeout(400);
  if (scrollToBottom) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(200);
  }
  await page.screenshot({ path: path.join(OUT, file) });
  await ctx.close();
  console.log("wrote", file);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  await pauseShot(browser, "pause-phone-light.png", { colorScheme: "light", waitMs: 3600 });
  await pauseShot(browser, "pause-phone-dark.png", { colorScheme: "dark", waitMs: 3600 });
  await pauseShot(browser, "pause-continue-phone-light.png", { colorScheme: "light", waitMs: 11000 });
  await pauseShot(browser, "pause-usage-phone-dark.png", { colorScheme: "dark", usage: USAGE, waitMs: 3600 });
  await settingsShot(browser, "settings-phone-light.png", { colorScheme: "light" });
  await settingsShot(browser, "settings-phone-dark.png", { colorScheme: "dark" });
  await settingsShot(browser, "settings-usage-phone-light.png", { colorScheme: "light", scrollToBottom: true });
  await browser.close();
})();
