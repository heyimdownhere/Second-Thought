# Second Thought

A Firefox add-on that makes you pause before opening distracting sites.

Open a site from your list and a calm, full-screen pause screen covers it. It shows your message (*"Is this really needed?"*) and a short countdown. **Nope, take me back** works right away. **Continue** only appears once the countdown ends, and the countdown only runs while you're actually looking at the tab.

It also keeps a private tally of your visits and time on those sites, today and this month, and can show it right on the pause screen.

Works on **Firefox for desktop** (140+) and **Firefox for Android** (142+). No accounts, no tracking, nothing leaves your browser, and no permission warnings at install.

<p>
  <img src="store/pause-phone-light.png" width="220" alt="Pause screen in light mode: 'Is this really needed?' with a countdown ring and a 'Nope, take me back' button">
  &nbsp;
  <img src="store/pause-usage-phone-dark.png" width="220" alt="Pause screen in dark mode with today's and this month's visits and time shown above the buttons">
  &nbsp;
  <img src="store/settings-phone-dark.png" width="220" alt="Settings page in dark mode: sites, wait time, message and when-to-ask options">
</p>

## Using it

Tap the toolbar button (on Android: **⋮ menu → Extensions → Second Thought**). That's the whole settings page, and changes save as you make them:

| Setting | What it does |
|---|---|
| **Sites** | Type `reddit.com` (or paste any URL) and tap **Add**. Firefox asks for permission for that one site. A site also covers its subdomains (`old.reddit.com`, `m.reddit.com`). Tap ✕ to remove a site. |
| **Wait time** | 5 / 10 / 30 / 60 seconds, or tap **Custom** and type any number. |
| **Message** | Pick one of five messages, or choose **Write my own…** and type yours. |
| **When to ask** | *Every time I open the site*: once you continue, that tab stays unlocked until it leaves the site. *Only if I've been away for N minutes*: no pause if you were on the site recently. |
| **Also ask after Firefox restarts** | On (default): a tab Firefox reopens on a listed site asks again. Off: tabs that were already open when Firefox started go straight through. |
| **Also ask when I switch back** | Off (default). On: coming back to a site's tab (from another tab or app, or after locking the phone) asks again. In *away* mode it only asks if you were gone longer than your minutes. "Nope" on this pause closes the tab. |
| **Theme** | *Auto* follows your system's light/dark setting. *Light* or *Dark* forces one for both the settings page and the pause screen. |
| **Your usage** | Visits and time for today and this month, across all your sites. A visit counts only when you tap **Continue**; "Nope" doesn't count. Time counts only while a site's tab is on screen after you got in. |
| **Show on the pause screen** | Off (default). On: the pause screen also shows today's and this month's visits and time, right above the buttons. |

## Project layout

```
manifest.json          MV3 manifest (Firefox desktop + Android)
background.js          content-script registration, visit logic, counter
content/pause.js       the pause screen: overlay, countdown, media pausing
options/options.*      settings page, also the toolbar popup
icons/                 add-on icons (icon.svg is the source)
store/                 screenshots for the AMO listing (not packaged)
tools/                 store-screenshots.js: regenerates store/ (npm run screenshots)
tests/                 automated tests (npm test; not packaged)
.github/workflows/     ci.yml: checks every PR; release.yml: releases merges to main
.github/scripts/       next-version.mjs: picks the next release version
```

The add-on is plain JS/HTML/CSS: no build step and no runtime dependencies. `package.json` only lists dev tools ([`web-ext`](https://github.com/mozilla/web-ext) and Playwright for the tests), and none of it is packaged.

### How it works (short version)

- **Permissions:** only `storage` and `scripting`. Site access is requested one site at a time when you add it (`*://*.site/*`), and given back when you remove it. The background script registers `content/pause.js` for each granted site at `document_start`, and re-syncs on startup, on install, and whenever the site list or permissions change. There's no `tabs` permission: Firefox only shows the add-on the addresses of tabs on your listed sites, so a tab whose address is hidden has left them.
- **Pause screen:** at `document_start` the script hides `<html>` with inline `!important` styles, so neither CSP nor site CSS can undo them. It pauses and mutes every `<video>`/`<audio>`, including ones inside shadow roots, then asks the background script whether this visit needs a pause. The overlay lives in a closed shadow root and is built without `innerHTML`.
- **Visits:** in *every time* mode, Continue sets a per-tab pass (`allow:<tabId>` in `storage.session`), cleared when the tab leaves the site or closes. In *away* mode, `active:<site>` in `storage.local` is refreshed every 30 s and on visibility changes while a visible tab is on the site. Coming back with Back/Forward counts as a new visit.
- **Restarting Firefox:** `storage.session` is cleared when Firefox quits, so reopened tabs ask again by default. At the start of each session the background notes which tabs are already open on a listed site (`restored:<tabId>`). With *Also ask after Firefox restarts* off, that lets their first load through.
- **Switching back:** with *Also ask when I switch back* on, the page is hidden as soon as the tab is hidden, and checked again (`reason: "return"`) when it's visible.
- **Usage:** `stats` in `storage.local` holds today's and this month's totals (local time) and resets itself when the day or month changes. Continue adds a visit. Each heartbeat reports how long the page was on screen since the last one. Counting stops while the tab is hidden or the pause screen is up, and slices over 45 s (sleep, frozen timers) are capped. Private windows aren't counted. Nothing leaves the device.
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

1. Add `reddit.com` → permission prompt → open reddit.com → pause screen appears, the page isn't visible, Continue isn't shown.
2. Switch to another tab mid-countdown, wait, come back → the number didn't move.
3. Countdown ends → Continue fades in → tap it → page and any video/audio come back. Browsing within Reddit, or reloading, doesn't prompt again. A **new** tab on Reddit does.
4. In that same tab, go to another site, then come back to Reddit → it prompts again.
5. Click a Reddit link from another site → **Nope** → you're back on that site. Open Reddit in a fresh tab → **Nope** → the tab closes. The counter in settings goes up.
6. Switch to *away* mode with 1 minute. Leave Reddit for over a minute and come back → it prompts. Come back sooner → it doesn't.
7. `old.reddit.com` is covered. Remove `reddit.com` → no more prompts.
8. With Reddit open in a tab (in *every time* mode), quit Firefox and start it again → the reopened tab asks again. Turn off *Also ask after Firefox restarts* and repeat → it doesn't.
9. Turn on *Also ask when I switch back*. Continue into Reddit, switch to another tab, then come back → the pause shows again. "Nope" closes the tab.
10. Switch **Theme** between Auto, Light and Dark → the settings page and the next pause screen follow it.
11. Continue into Reddit and stay a minute → *Your usage* shows 1 visit and about 1m today. "Nope" doesn't add a visit. Turn on *Show on the pause screen* → the next pause shows the same numbers.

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

**Branch protection** (once, in GitHub **Settings → Rules → Rulesets → New branch ruleset**): target the default branch, turn on **Restrict deletions**, **Block force pushes**, **Require a pull request before merging**, and **Require status checks to pass** with the check **Lint, test, build**. To have a PR merge by itself as soon as its checks pass, also turn on **Settings → General → Allow auto-merge**, then use **Enable auto-merge** on the PR.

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

> Pause before you open the sites that eat your time. Second Thought asks "Is this really needed?" and makes you wait a few seconds before letting you in. Turning back is always one tap away.

**Description:**

> You know the reflex. You open a new tab, your fingers type "red…", and twenty minutes are gone.
>
> Second Thought puts a small speed bump in front of the sites you choose. When you open one, the page stays hidden behind a calm screen that asks "Is this really needed?" and counts down a few seconds. "Nope, take me back" is there right away. "Continue" only shows up once the timer ends, and the timer only runs while you're actually looking at the tab, so you can't leave it in the background and wait it out.
>
> Often, those few seconds are all it takes to change your mind.
>
> Everything you can set fits on one screen:
> • Your sites. Type reddit.com, and old.reddit.com and m.reddit.com are covered too.
> • How long to wait: 5, 10, 30 or 60 seconds, or any number you like.
> • What it asks you. Pick one of five messages, or write your own.
> • When to ask: every time you open the site, or only if you've been away for a while.
> • Whether to ask again when you switch back to the tab, or after Firefox restarts.
> • Light, dark, or follow your system.
>
> It also keeps a quiet tally of how many times you went in today and this month, and how long you stayed. Turning back doesn't count as a visit. If you'd like to see those numbers right on the pause screen, there's a switch for that.
>
> Videos and sound stay paused until you continue. Nothing is shared with anyone: no accounts, no tracking, no ads. Everything stays in your browser, nothing is saved from private windows, and Firefox only asks for access to the sites you add.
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

## License

MIT
