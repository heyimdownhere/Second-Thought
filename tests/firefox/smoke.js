// Real-Firefox smoke test. Run with `npm run test:firefox` (needs Firefox;
// geckodriver comes with Selenium Manager). CI runs it on every pull request.
//
// The other tests run the add-on's code in Chromium with a faked browser.*.
// This one packages the add-on exactly as the store build is packaged,
// loads it into real desktop Firefox, and walks through the main journey:
//   add a site in settings -> permission granted -> content script
//   registered -> pause screen covers the page (closed shadow root, page
//   hidden) -> countdown -> Continue -> page back, reload doesn't pause ->
//   fresh tab pauses again -> Nope closes it -> the counters moved.
//
// What it can't catch: problems specific to Firefox for Android. Android
// rejects some things desktop accepts (that's how 1.0.2/1.0.3 broke), so
// the faked-Android checks in integration.test.js stay important, and so
// does trying a build on a real phone.
//
// Set SCREENSHOT_DIR to also save screenshots; a failure always saves one
// (plus the page source) into tests/firefox/out/.
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { Builder, By } = require("selenium-webdriver");
const firefox = require("selenium-webdriver/firefox");

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(__dirname, "out");
const ADDON_ID = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8")).browser_specific_settings.gecko.id;
// A fixed moz-extension:// address for the add-on, so the test can open its pages.
const UUID = "5a1f0b0e-7d3c-4c1f-9b6e-2f8a4d6c1e11";
const OPTIONS_URL = `moz-extension://${UUID}/options/options.html`;
const SITE = "127.0.0.1";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...args) => console.log(...args);

async function waitFor(fn, ms, what) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await sleep(250);
  }
  throw new Error(`Timed out after ${ms / 1000}s waiting for ${what}` + (last ? ` (last error: ${last.message})` : ""));
}

async function main() {
  // 1. Package the add-on the way the release does.
  const artifacts = fs.mkdtempSync(path.join(os.tmpdir(), "st-build-"));
  const build = spawnSync("npx", ["web-ext", "build", "--overwrite-dest", "--artifacts-dir", artifacts], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (build.status !== 0) throw new Error("web-ext build failed:\n" + build.stdout + build.stderr);
  const zip = path.join(artifacts, fs.readdirSync(artifacts).find((f) => f.endsWith(".zip")));
  log(`# real Firefox: ${path.basename(zip)}`);

  // 2. A tiny local "site" to pause.
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    res.setHeader("content-security-policy", "default-src 'none'"); // must not block the pause screen's CSS
    res.end('<!doctype html><title>Test site</title><h1 id="real">The real page</h1>');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const siteUrl = `http://${SITE}:${server.address().port}/`;

  // 3. Firefox. With the optional-permission prompt switched off, asking for
  // a site's permission is granted without a dialog nobody could click.
  const options = new firefox.Options()
    .addArguments("-headless")
    .setPreference("extensions.webextensions.uuids", JSON.stringify({ [ADDON_ID]: UUID }))
    .setPreference("extensions.webextOptionalPermissionPrompts", false);
  if (process.env.FIREFOX_BIN) options.setBinary(process.env.FIREFOX_BIN);
  // geckodriver's --allow-system-access (it can't be passed as a Firefox
  // argument) is what lets openExtensionPage() use the "chrome" context.
  const service = new firefox.ServiceBuilder().addArguments("--allow-system-access");
  const driver = await new Builder()
    .forBrowser("firefox")
    .setFirefoxOptions(options)
    .setFirefoxService(service)
    .build();

  let failed = false;
  const run = async (name, fn) => {
    try {
      await fn();
      log(`PASS  ${name}`);
    } catch (e) {
      failed = true;
      log(`FAIL  ${name}\n      ${e && e.message ? e.message : e}`);
      throw e;
    }
  };
  const overlays = () => driver.executeScript("return document.querySelectorAll('second-thought').length");
  const pageHidden = () =>
    driver.executeScript("return document.documentElement.style.getPropertyValue('visibility') === 'hidden'");
  const shadow = async () => (await driver.findElement(By.css("second-thought"))).getShadowRoot();
  const text = async (css) => (await driver.findElement(By.css(css))).getText();

  // Firefox won't let WebDriver navigate straight to the add-on's own
  // moz-extension:// pages ("Navigation ... is not allowed in this context"),
  // so open them the way the browser itself would: as a trusted tab, from the
  // privileged ("chrome") side, then switch back to the page side.
  async function openExtensionPage(url) {
    const before = await driver.getAllWindowHandles();
    await driver.setContext(firefox.Context.CHROME);
    try {
      await driver.executeScript(
        `const url = arguments[0];
         const tab = gBrowser.addTrustedTab
           ? gBrowser.addTrustedTab(url)
           : gBrowser.addTab(url, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
         gBrowser.selectedTab = tab;`,
        url
      );
    } finally {
      await driver.setContext(firefox.Context.CONTENT);
    }
    const handle = await waitFor(
      async () => (await driver.getAllWindowHandles()).find((h) => !before.includes(h)),
      10000,
      "the settings tab to open"
    );
    await driver.switchTo().window(handle);
  }

  // Opens the site and waits for the pause screen. The settings page shows
  // Active only once the script is registered, so the first try should work;
  // reloading until it shows up just guards against a slow start.
  async function openSiteWithPause() {
    const end = Date.now() + 30000;
    while (Date.now() < end) {
      await driver.get(siteUrl);
      try {
        await waitFor(async () => (await overlays()) === 1, 3000, "the pause screen");
        return;
      } catch {
        // not registered yet, try again
      }
    }
    throw new Error("the pause screen never appeared on the site");
  }

  try {
    const version = (await driver.getCapabilities()).get("browserVersion");
    log(`# Firefox ${version}`);

    await run("the add-on installs and its settings page opens", async () => {
      await driver.installWebExtension(zip, { permanent: false }); // temporary: it's unsigned
      await openExtensionPage(OPTIONS_URL);
      await waitFor(async () => (await driver.getTitle()) === "Second Thought", 10000, "the settings page");
    });
    const settingsTab = await driver.getWindowHandle();

    await run("adding a site gets its permission granted and shows Active", async () => {
      await driver.findElement(By.id("site-input")).sendKeys(SITE);
      await driver.findElement(By.css("#add-form button[type=submit]")).click();
      // "Active" only shows once the permission is granted AND the pause
      // script is really registered (the settings page asks Firefox).
      await waitFor(
        async () => (await text("#site-list li .status.active")) === "Active",
        15000,
        "the site to show Active (not 'Needs permission' or 'Not active')"
      );
    });

    await run("a 5 second wait can be chosen", async () => {
      await driver.findElement(By.css('[data-seconds="5"]')).click();
      await waitFor(
        async () => (await driver.findElement(By.css('[data-seconds="5"]')).getAttribute("aria-pressed")) === "true",
        5000,
        "the 5s button to be selected"
      );
    });

    await run("opening the site shows the pause screen and hides the page", async () => {
      await driver.switchTo().newWindow("tab");
      await openSiteWithPause();
      if (!(await pageHidden())) throw new Error("the page isn't hidden behind the pause screen");
      const root = await shadow();
      const screen = await root.findElement(By.css(".screen"));
      if ((await screen.getCssValue("position")) !== "fixed") throw new Error("the site's CSP blocked the pause screen's CSS");
      // The card fades in from opacity 0, and WebDriver only reads visible
      // text, so read it once the fade is done (reading it at once made the
      // message come back empty now and then).
      const h1 = await root.findElement(By.css("h1"));
      let message = "";
      try {
        await waitFor(async () => (message = await h1.getText()) === "Is this really needed?", 5000, "the message");
      } catch {
        throw new Error(`unexpected message: ${message}`);
      }
      const nope = await root.findElement(By.css(".nope"));
      try {
        await waitFor(() => nope.isDisplayed(), 5000, "'Nope'");
      } catch {
        throw new Error("'Nope' isn't showing");
      }
      if (await (await root.findElement(By.css(".continue"))).isDisplayed()) throw new Error("'Continue' is showing too early");
    });

    await run("Continue appears after the countdown and lets you in", async () => {
      const root = await shadow();
      const cont = await root.findElement(By.css(".continue"));
      await waitFor(() => cont.isDisplayed(), 15000, "'Continue' to appear");
      await sleep(600); // taps right as it fades in are ignored on purpose
      await cont.click();
      await waitFor(async () => (await overlays()) === 0, 5000, "the pause screen to go away");
      if (await pageHidden()) throw new Error("the page is still hidden");
      if ((await text("#real")) !== "The real page") throw new Error("the page content isn't showing");
    });

    await run("reloading in the same tab doesn't pause again", async () => {
      await driver.navigate().refresh();
      await waitFor(async () => (await text("#real")) === "The real page", 5000, "the page");
      await sleep(1500); // a pause, if there were one, would be up by now
      if ((await overlays()) !== 0) throw new Error("the pause screen came back after a reload");
      if (await pageHidden()) throw new Error("the page was hidden after a reload");
    });

    await run("a fresh tab pauses again, and Nope leaves", async () => {
      await driver.switchTo().newWindow("tab");
      const freshTab = await driver.getWindowHandle();
      await openSiteWithPause();
      const root = await shadow();
      await (await root.findElement(By.css(".nope"))).click();
      // In a tab with nothing to go back to, Nope closes the tab; otherwise
      // it goes back. Either way the site is no longer showing.
      await waitFor(
        async () => {
          const handles = await driver.getAllWindowHandles();
          if (!handles.includes(freshTab)) return true;
          return (await driver.getCurrentUrl()) !== siteUrl;
        },
        8000,
        "Nope to close the tab or go back"
      );
    });

    await run("the settings page counted the visit and the turn back", async () => {
      // The settings page updates its numbers live, so no reload is needed.
      await driver.switchTo().window(settingsTab);
      await waitFor(async () => (await text("#visits-day")) === "1", 10000, "'1' visit today");
      await waitFor(async () => (await text("#back-day")) === "1", 10000, "'1' turned back today");
    });

    if (process.env.SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.SCREENSHOT_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.SCREENSHOT_DIR, "firefox-settings.png"), await driver.takeScreenshot(), "base64");
    }
  } catch (e) {
    failed = true;
    fs.mkdirSync(OUT, { recursive: true });
    try {
      fs.writeFileSync(path.join(OUT, "failure.png"), await driver.takeScreenshot(), "base64");
      fs.writeFileSync(path.join(OUT, "failure.html"), await driver.getPageSource());
      log(`# saved a screenshot and the page source to ${OUT}`);
      log(`# url: ${await driver.getCurrentUrl()}`);
    } catch {
      // the window may already be gone
    }
  } finally {
    await driver.quit().catch(() => {});
    server.close();
  }

  log(failed ? "\nFAILED" : "\nALL PASSED");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
