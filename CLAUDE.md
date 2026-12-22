# Second Thought: notes for Claude

Firefox MV3 add-on (desktop + Android) that shows a pause screen before
distracting sites. Plain JS/HTML/CSS. No build step and no runtime
dependencies. `package.json` lists dev tools only (Playwright, web-ext).
**The README is for people who use the add-on**: what it does, install,
settings, FAQ, privacy. Keep it that way. Everything for the developer
(how it works, testing, releasing, the store listing) lives in this file,
under "Developer reference" below.

## How changes ship (the rules)

- **Never push to `main` directly.** Work on a branch, open a PR into
  `main`, and let CI pass. `main` is meant to be protected by a ruleset
  that requires a PR and the **Lint, test, build** check.
- **Merging a PR is the release**: every push to `main` runs the release,
  which ships if the add-on itself (`manifest.json`, `background.js`,
  `content/`, `options/`, `icons/`) differs from the latest `v*` tag.
  Otherwise (README, tests, `store/`, `.github/` or this file only) it
  releases nothing. Unreleased add-on changes go out with the next merge.
- Merge only when the user has asked for it. Their standing request is
  "if all tests and builds pass, promote it", so once CI is green on the
  PR's head, merging is expected. Never merge red or unchecked PRs.
- **Don't tag releases or bump versions by hand.** The workflow does both.

## Versioning (automatic)

`.github/scripts/next-version.mjs` picks the release version:

- `manifest.json` version **above** the latest `vX.Y.Z` tag → used as is
  (a manual bump, e.g. set `"version": "1.1.0"` in the PR for a feature
  release).
- Otherwise → latest tag + 1 patch (`1.0.3` → `1.0.4`).

The picked version is stamped into the built zip only and **not committed
back** (`main` only takes PRs). So `manifest.json` on `main` can lag behind
the latest release; **the git tags are the source of truth**. Check them
with `git fetch --tags && git tag --list 'v*'`. Every AMO upload needs a
higher version than any before it, and this guarantees it.

## Workflows

- `.github/workflows/ci.yml`: on PRs into `main`, manual runs, and when
  called by release. Two jobs:
  - **Lint, test, build**: `npm ci`, `npx playwright install --with-deps
    chromium`, `npm run lint` (warnings are errors), `npm test`,
    `npm run build`. The PR run's summary says which version merging will
    release. The zip is under Artifacts.
  - **Real Firefox** (`npm run test:firefox`): loads the built add-on into
    real desktop Firefox and walks the main journey (see "Real Firefox
    test" below). It's skipped when the Release workflow calls ci.yml (a
    merged PR already passed it). Both jobs should be required checks.
- `.github/workflows/release.yml`: on every push to `main`, or manual
  **Run workflow**. `.github/scripts/release-plan.sh` picks one of:
  - **release**: the add-on paths differ from the latest tag. Re-runs
    CI, picks the version, builds, `gh release create vX.Y.Z --target
    <sha>` (this creates the tag), then `web-ext sign --channel=listed`
    if the `AMO_JWT_ISSUER` / `AMO_JWT_SECRET` secrets exist (they do).
    After a successful submission it attaches `amo-submitted.txt` to the
    GitHub Release.
  - **store**: nothing new, but the latest release has no
    `amo-submitted.txt` (the store step failed once). It resubmits just
    that version. The store's "Version X already exists" counts as
    submitted. Triggered by re-running the failed job or by the next
    merge. v1.2.0 went through this path on its first run.
  - **none**: nothing to do.
  The store step only submits: Mozilla reviews it, then emails the user.

## Limits of Claude cloud sessions on this repo

These were hit before, so don't retry them:

- **Pushing tags is refused (HTTP 403).** That's fine: tags come from the
  release workflow.
- **Starting a workflow by hand (workflow_dispatch) is refused** ("Resource
  not accessible by integration"). It isn't needed: merging any PR releases
  whatever's unreleased. The **Run workflow** button exists only on desktop
  github.com, not in the GitHub mobile app.
- A direct push to `main` may also be blocked by the session's safety
  checks. Use a PR.
- No Firefox here (Mozilla download hosts are blocked), so the Real
  Firefox test can only be run by CI: open the PR, push fixes, read the
  job log with `gh api repos/.../actions/jobs/<id>/logs`. The other tests
  run in Chromium. Say so when reporting, and remind the user to try
  Android on a real phone: neither test covers Android-only behavior.

## Before opening a PR

```sh
npm ci && npx playwright install chromium   # first time
npm run lint      # must be 0 errors / 0 warnings / 0 notices
npm test          # tests/*.test.js; all must pass
npm run test:firefox   # real Firefox; needs Firefox installed (CI runs it)
```

Add or update tests in `tests/` for behavior changes. When the UI changes,
update the README and regenerate the store screenshots with
`npm run screenshots` (all at Galaxy S26 Ultra size, 1440x3120, as the
user asked; see `tools/store-screenshots.js`).

## Code rules worth knowing

- Private windows: **never write anything from a private tab to
  `storage.local`** (Mozilla policy). This includes usage stats. Messages
  carry `priv` from `sender.tab.incognito`.
- Permissions are only `storage` and `scripting`, with per-site optional
  host permissions. Don't add `tabs` or `<all_urls>`.
- The pause screen builds its DOM without `innerHTML` (AMO review).
- Background is an event page: keep state in `storage.local` /
  `storage.session`, not globals.
- Firefox for Android throws on event filters it doesn't support (e.g.
  `tabs.onUpdated`'s `{ properties }`). A top-level throw in
  `background.js` stops every listener after it from being added, which
  broke the add-on on Android in 1.0.2 and 1.0.3. Wrap such calls in
  try/catch with an unfiltered fallback. Chromium tests won't catch it;
  `makeBg(..., { android: true })` in the integration test fakes it.
- Pause screen sizes are multiples of `--u` (viewport units), never
  plain px: sites without a mobile viewport are laid out about 980px wide
  on phones, which shrinks px-sized UI.
- Commits and PRs must not mention model names or IDs.


## To do (leftovers)

Last updated 2026-12-13 (AMO has 1.2.2 live). Tick items off (or delete them) as they're done, and add new ones as they come up. Keep it short: this is what's still open, not a history.

**For the owner** (only they can do these):
- [ ] **Try 1.2.1 on the phone** once Mozilla approves it. Settings: every site shows a green **Active**. Open a listed site in a new tab: the pause screen appears. Tap Continue and stay a minute: *Your usage* shows the visit and time. Tap Nope on another visit: *turned back* and *saved* go up. The Android pause screen was broken in 1.0.2 and 1.0.3 and fixed since, but it hasn't been confirmed on a real phone yet.
- [ ] **Branch ruleset**: checked 2026-12-13: there is **no ruleset and no branch protection** on `main` at all. Create one as in "Branch protection" below, with **Lint, test, build** and **Real Firefox** as required checks.
- [ ] **Store page** (Developer Hub → Edit Product Page): the summary and description are in (checked 2026-12-13 via the AMO API). Only 4 screenshots are up; upload the 6 in `store/` in the order listed there (the settings ones show **Active** since 1.2.1).
- [x] **Store category**: set (*Privacy & Security* and *Social & Communication*, per the AMO API).
- [x] **README install link**: checked 2026-12-13, it opens the public listing.

**For Claude** (ask first where marked):
- [ ] **Android coverage in CI** (ask first): run the add-on in Firefox for Android on an emulator. The Real Firefox test is desktop only, and desktop accepts things that broke Android. It's heavy (about 10 minutes) and can be flaky.
- [ ] **Day-by-day turned back** (ask first): a per-day view of times turned back across the month, if that's what "daily per month" meant. It was asked and never answered; today and this month are what exist.
- [ ] **Watch the Real Firefox test for flakiness.** It flaked once (2026-12-06: the pause message read as empty). Cause: the card fades in from opacity 0 and WebDriver only reads visible text; the test now waits for the text. Keep watching; if it flakes again, find the cause rather than re-running.
- [x] **Small upkeep**: Dependabot is set up (`.github/dependabot.yml`): one grouped PR a week for actions and one for the npm dev tools. Its first actions PR should bump `checkout` and `setup-node` from v5 to v7. Those PRs touch no add-on files, so merging them releases nothing.

**Out of scope on purpose** (the owner's original brief; don't add): schedules or time windows, per-site settings, passwords, block sets, regex, keyword blocking, sync, and analytics beyond the usage totals already there.


# Developer reference

(Moved from the README so the README stays user-facing.)

## Project layout

```
manifest.json          MV3 manifest (Firefox desktop + Android)
background.js          content-script registration, visit logic, counter
content/pause.js       the pause screen: overlay, countdown, media pausing
options/options.*      settings page, also the toolbar popup
icons/                 add-on icons (icon.svg is the source)
store/                 screenshots for the AMO listing (not packaged)
docs/                  GitHub Pages site (index.html) and design work in docs/design/ (not packaged)
tools/                 store-screenshots.js: regenerates store/ (npm run screenshots)
tests/                 automated tests (npm test; not packaged);
                       tests/firefox/smoke.js is the real-Firefox test
.github/workflows/     ci.yml: checks every PR; release.yml: releases merges to main
.github/scripts/       next-version.mjs: picks the next release version
.github/dependabot.yml weekly grouped update PRs for actions and dev tools
```

The add-on is plain JS/HTML/CSS: no build step and no runtime dependencies. `package.json` only lists dev tools ([`web-ext`](https://github.com/mozilla/web-ext) and Playwright for the tests), and none of it is packaged.

### How it works (short version)

- **Permissions:** only `storage` and `scripting`. Site access is requested one site at a time when you add it (`*://*.site/*`), and given back when you remove it. The background script registers `content/pause.js` for each granted site at `document_start`, and re-syncs on startup, on install, and whenever the site list or permissions change. There's no `tabs` permission: Firefox only shows the add-on the addresses of tabs on your listed sites, so a tab whose address is hidden has left them. In settings, each site row shows its real state: **Active** (granted and the pause script is registered, checked with `scripting.getRegisteredContentScripts()`), **Starting…** (a sync is in flight), **Needs permission · tap to grant**, or **Not active · tap to fix** (granted but not registered even after a sync). If the scripting API can't be read, granted sites just show Active.
- **Pause screen:** at `document_start` the script hides `<html>` with inline `!important` styles, so neither CSP nor site CSS can undo them. It pauses and mutes every `<video>`/`<audio>`, including ones inside shadow roots, then asks the background script whether this visit needs a pause. The overlay lives in a closed shadow root and is built without `innerHTML`.
- **Visits:** in *every time* mode, Continue sets a per-tab pass (`allow:<tabId>` in `storage.session`), cleared when the tab leaves the site or closes. In *away* mode, `active:<site>` in `storage.local` is refreshed every 30 s and on visibility changes while a visible tab is on the site. Coming back with Back/Forward counts as a new visit.
- **Restarting Firefox:** `storage.session` is cleared when Firefox quits, so reopened tabs ask again by default. At the start of each session the background notes which tabs are already open on a listed site (`restored:<tabId>`). With *Also ask after Firefox restarts* off, that lets their first load through.
- **Switching back:** with *Also ask when I switch back* on, the page is hidden as soon as the tab is hidden, and checked again (`reason: "return"`) when it's visible.
- **Usage:** `stats` in `storage.local` holds today's and this month's totals (local time) and resets itself when the day or month changes. Continue adds a visit; Nope adds to `dayBack`/`monthBack` (the all-time `turnedBack` counter is separate). Time comes in stretches of at most 45 s (`ms` and `at`, when it ended); `recent` holds the last two minutes' stretches so the same moment in two windows counts once, and only the part after midnight goes to the new day or month. `allVisits`/`allMs` never reset; the settings page's "saved" = turned back × (`allMs` ÷ `allVisits`). Stats from before 1.2.0 have no all-time fields, so the first update seeds them from this month's. Each heartbeat reports how long the page was on screen since the last one. Counting stops while the tab is hidden or the pause screen is up, and slices over 45 s (sleep, frozen timers) are capped. Private windows aren't counted. Nothing leaves the device.
- **Private windows:** nothing from a private tab is written to `storage.local`. Private tabs only get their in-memory pass in `storage.session`.

## Develop and test

Requires a current Node.js LTS.

```sh
npm ci                           # installs the dev tools
npx playwright install chromium  # once, for the tests
npm run lint                     # must report 0 errors / 0 warnings / 0 notices
npm test                         # automated tests (see below)
npx web-ext run                  # launches a temporary Firefox profile with the add-on
npm run build                    # makes web-ext-artifacts/second_thought-<version>.zip
npm run screenshots              # regenerates the store/ screenshots
```

`npm test` runs `tests/*.test.js`. The integration test runs the real `background.js` in Node, with a fake `browser.*` API, wired to the real `content/pause.js` in Chromium pages. It covers the pause screen, countdown, media, visits, both modes, restarts, switching back, usage and private windows. The settings test drives `options/options.html`. Chromium stands in for Firefox, so still try changes in Firefox with `npx web-ext run`. Set `SCREENSHOT_DIR=some/folder` to also save screenshots.

### Real Firefox test

`npm run test:firefox` (`tests/firefox/smoke.js`, Selenium + geckodriver) packages the add-on like the release does, installs it as a temporary add-on in headless desktop Firefox, and walks the journey: add `127.0.0.1` in settings (permission granted through the real Add button, with `extensions.webextOptionalPermissionPrompts` off so there's no dialog) → the site shows **Active** → pause screen covers the page (closed shadow root, read through WebDriver's `getShadowRoot`) → Continue → reload doesn't pause → a fresh tab pauses and **Nope** leaves → the settings counters moved. Things it had to work around, in case they come back:
- Firefox refuses WebDriver navigation to `moz-extension://` pages, so the settings page is opened from the privileged side (`gBrowser.addTrustedTab`), which needs geckodriver's `--allow-system-access` (via a `ServiceBuilder`; it can't be passed as a Firefox argument).
- The add-on gets a fixed `moz-extension://` UUID through the `extensions.webextensions.uuids` pref.
- `ShadowRoot.findElement` returns a plain promise: await it before using the element.

It can't catch Android-only problems (desktop accepts what Android rejected in 1.0.2/1.0.3), so keep the faked-Android cases in `integration.test.js`.

### On an Android phone (USB)

1. On the phone, turn on **Developer options → USB debugging**. In Firefox for Android, turn on **Settings → Remote debugging via USB**.
2. Connect the phone, then on the computer:
   ```sh
   adb devices                                   # note the device id
   npx web-ext run -t firefox-android --android-device <id>
   # if several Firefox builds are installed, choose one:
   #   --firefox-apk org.mozilla.firefox  (or org.mozilla.fenix for Nightly)
   ```
   Firefox starts on the phone with the add-on loaded temporarily. It goes away when you stop `web-ext`.

### Manual checklist

1. Add `reddit.com` → permission prompt → the row shows **Active** → open reddit.com → pause screen appears, the page isn't visible, Continue isn't shown.
2. Switch to another tab mid-countdown, wait, come back → the number didn't move.
3. Countdown ends → Continue fades in → tap it → page and any video/audio come back. Browsing within Reddit, or reloading, doesn't prompt again. A **new** tab on Reddit does.
4. In that same tab, go to another site, then come back to Reddit → it prompts again.
5. Click a Reddit link from another site → **Nope** → you're back on that site. Open Reddit in a fresh tab → **Nope** → the tab closes. The counter in settings goes up.
6. Switch to *away* mode with 1 minute. Leave Reddit for over a minute and come back → it prompts. Come back sooner → it doesn't.
7. `old.reddit.com` is covered. Remove `reddit.com` → no more prompts.
8. With Reddit open in a tab (in *every time* mode), quit Firefox and start it again → the reopened tab asks again. Turn off *Also ask after Firefox restarts* and repeat → it doesn't.
9. Turn on *Also ask when I switch back*. Continue into Reddit, switch to another tab, then come back → the pause shows again. "Nope" closes the tab.
10. Switch **Theme** between Auto, Light and Dark → the settings page and the next pause screen follow it.
11. Continue into Reddit and stay a minute → *Your usage* shows 1 visit and about 1m today. "Nope" doesn't add a visit but adds 1 *turned back*, and *saved* shows about 1m (one turn-back × a 1m average visit). Turn on *Show on the pause screen* → the next pause shows the visits and time.
12. Switch **Pause screen size** between Small and Huge → the next pause screen follows it, and on old.reddit.com (no mobile viewport) it's as big as on www.reddit.com. Rotate the phone during a pause → it resizes and still fits.
13. Deny the permission prompt for a site → its row says **Needs permission · tap to grant**; tapping it and allowing turns it **Active**. A row that says **Not active · tap to fix** means the permission is granted but the pause script isn't registered: tap it, and if it stays that way, that's a bug to chase.

## Releasing

Every Firefox add-on has to be signed by Mozilla. Second Thought is **listed** on addons.mozilla.org (AMO), so anyone can install it on desktop and Android, and updates reach users automatically.

### Release a new version

Every change reaches `main` through a pull request, and merging is the release:

1. **Open a pull request into `main`.** The **CI** workflow (`ci.yml`) lints, runs `npm test`, and builds. The PR can only merge once that passes. The run's summary says which version merging will release, and the built zip is under **Artifacts** for testing.
2. **Merge it.** If the add-on itself (`manifest.json`, `background.js`, `content/`, `options/` or `icons/`) differs from the latest release tag, the **Release** workflow (`release.yml`):
   1. runs the same checks again,
   2. picks the version (below),
   3. tags the merge commit `vX.Y.Z` and creates a GitHub Release with the zip,
   4. submits that version to AMO for review (when the AMO secrets are set).

   If the add-on hasn't changed since the last release (a PR that only touches the README, tests, screenshots or workflows), nothing is released. Add-on changes that somehow missed a release go out with the next merge.

**Versions:**
- **Automatic:** the release is the latest `vX.Y.Z` tag plus one patch (`1.0.3` → `1.0.4`). You don't have to touch `manifest.json`.
- **Manual:** to jump to a specific version (e.g. a feature release `1.1.0`), set `"version"` in `manifest.json` in your PR. Any version above the latest tag is used as is. Releases after it continue from there (`1.1.1`, …).

The picked version is written into the built zip only, not committed back. So between manual bumps, `manifest.json` can show an older number than the latest release; the tags are the record. Every AMO upload needs a version higher than any before it, which this guarantees.

**Releasing by hand:** usually not needed, because the next merge picks up anything unreleased. To run it anyway, use **Actions → Release → Run workflow** on `main`. That button is on desktop github.com only; the mobile app doesn't show it.

**If only the store step fails** (say Mozilla wants a new agreement accepted), the tag and GitHub Release already exist. Fix the cause, then re-run the failed job in the Actions page (or just merge the next change): the workflow sees the release has no `amo-submitted.txt` marker and retries only the store upload.

**Branch protection** (once, in GitHub **Settings → Rules → Rulesets → New branch ruleset**): target the default branch, turn on **Restrict deletions**, **Block force pushes**, **Require a pull request before merging**, and **Require status checks to pass** with the checks **Lint, test, build** and **Real Firefox**. To have a PR merge by itself as soon as its checks pass, also turn on **Settings → General → Allow auto-merge**, then use **Enable auto-merge** on the PR.

**One-time setup** (already done for this repo): generate API keys in the AMO Developer Hub under **Tools → Manage API Keys**, then add them in GitHub under **Settings → Secrets and variables → Actions** as `AMO_JWT_ISSUER` (the "JWT issuer") and `AMO_JWT_SECRET` (the "JWT secret"). Without them, releases still build and create the GitHub Release; upload its zip in the Developer Hub by hand.

### Store listing

Reference for the listing on AMO (Developer Hub → your add-on → **Edit Product Page**):

- **Name:** Second Thought
- **Category:** the closest one on offer (e.g. *Other*).
- **License:** MIT
- **Privacy policy:** not needed. The add-on collects and sends nothing, and the manifest declares `data_collection_permissions: none`.
- **Support:** the GitHub repo's Issues page.
- **Screenshots** (in `store/`), all at Galaxy S26 Ultra size (1440×3120, laid out like Firefox on that phone), in this order:
  1. `pause-phone-light.png`: the pause screen mid-countdown
  2. `pause-continue-phone-light.png`: the countdown done, with **Continue** showing
  3. `pause-usage-phone-dark.png`: the pause screen with usage shown, in dark
  4. `settings-phone-light.png` / `settings-phone-dark.png`: the settings page
  5. `settings-usage-phone-light.png`: the bottom of settings, with *Your usage*

  `npm run screenshots` regenerates them from the current code.
- **Icon:** taken from `icons/icon-128.png` automatically.
- **Source code question** ("Do you use code generators, minifiers, bundlers…?"): **No**.

**Summary** (AMO limit: 250 characters):

> Makes you stop and think before opening the sites that eat your time. A short countdown and one simple question: is this really needed? No permission warnings, no access to your tabs, and nothing saved but your settings and usage totals.

**Description** (written in the developer's voice; edit freely):

> I made Second Thought because I kept opening Reddit without meaning to. Not on purpose, just muscle memory. New tab, type a couple of letters, and half an hour's gone.
>
> Now when I open one of my sites, it doesn't load right away. I get a plain screen asking "Is this really needed?" and a short countdown. If the answer's no, I tap "Nope, take me back" and that's it. If it's yes, "Continue" shows up when the countdown ends. The countdown only runs while you're looking at the tab, so you can't leave it in the background and come back later.
>
> It's a small thing, but most of the time those ten seconds are enough for me to close it.
>
> You can change:
> • which sites it covers (subdomains included)
> • how long the wait is
> • the message (pick one of a few, or write your own)
> • whether it asks every time, or only after you've been away for a while
> • whether it asks again when you switch back to the tab, or after Firefox restarts
> • light or dark mode
>
> It also counts how many times you actually went in and how long you stayed, today and this month, plus how often you backed out and roughly how much time that saved you. You can show your visits and time on the pause screen too, if you want the reminder.
>
> It doesn't collect anything. No account, no tracking, no ads. There are no permission warnings when you install it, and it can't see your tabs or your history: it only gets access to the sites you add. The only things it saves are your settings and the visit and time totals, and they stay in Firefox on your device. Nothing is saved from private windows.
>
> Works on Firefox for Android and desktop.

**Notes to reviewer:**

> No build step, no remote code, no third-party libraries; all files are hand-written and unminified. Permissions: only `storage` (settings) and `scripting` (registers the content script only for sites the user adds); no `tabs` permission. Tab URLs are only visible for sites the user granted, which is all the add-on needs: a tab whose URL is hidden has left the user's sites. Host access is requested per site at runtime via `optional_host_permissions`; nothing is requested at install. No data leaves the browser (`data_collection_permissions: none`). Settings, a per-site "last active" time and today's/this month's usage totals are kept in `storage.local`; nothing from private windows is written there (private tabs only get an in-memory per-tab pass in `storage.session`). The pause screen is user-configured and only closes a tab or goes back when the user taps "Nope".
>
> To test: open the toolbar popup, add `example.com`, allow the permission, then open https://example.com. A pause screen appears; "Continue" shows after 10 seconds. No account or credentials needed.

### Signing a private copy

To use a build before it's approved, sign an **unlisted** copy. That's signed automatically in a few minutes, with no human review. Give it a version above the last release but below the next one (e.g. `1.0.3.1`), and don't commit that version change:

```sh
npx web-ext sign --channel=unlisted --api-key=$AMO_JWT_ISSUER --api-secret=$AMO_JWT_SECRET
```

The signed `.xpi` is saved in `web-ext-artifacts/`. Install it:

- **Firefox desktop:** `about:addons` → ⚙ → **Install Add-on From File…** and pick the `.xpi`, or drag it onto a Firefox window.
- **Firefox for Android:** copy the `.xpi` to the phone. In Firefox, go to **Settings → About Firefox** and tap the Firefox logo 5 times to unlock the hidden menu. Then go back to **Settings**, tap **Install extension from file**, and pick the `.xpi`. Some users report the option missing on Android versions below 10.

It uses the same add-on ID as the store version, so installing the store version later replaces it and keeps your settings. Signed add-ons keep working permanently; temporary installs from `web-ext run` don't.
