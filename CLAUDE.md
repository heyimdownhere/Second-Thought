# Second Thought: developer notes

Firefox MV3 add-on (desktop + Android) that shows a pause screen before
distracting sites. Plain JS/HTML/CSS, no build step, no runtime dependencies;
`package.json` only has dev tools. **The README is for people who use the
add-on. Keep it that way**: everything for developers goes in this file.

## Rules

Shipping:

- **Never push to `main` directly.** Work on a branch, open a PR, let CI pass.
- **Merging a PR is the release** if it changes the add-on itself. Merge only
  when the user has asked for it. Their standing request is "if all tests and
  builds pass, promote it", so merging is expected once CI is green on the PR's
  head. Never merge red or unchecked PRs.
- **Don't tag releases or bump versions by hand.** The workflow does both.
- Commits and PRs must not mention model names or IDs.

Code:

- **Never write anything from a private tab to `storage.local`** (Mozilla
  policy), usage stats included. Handlers get `priv` from `sender.tab.incognito`.
- Permissions are only `storage` and `scripting`, with per-site optional host
  permissions. Don't add `tabs` or `<all_urls>`.
- No `innerHTML` in the pause screen (AMO review). Set its CSS with
  `style.textContent`: Firefox lets a strict site CSP block it otherwise.
- The background is an event page: keep state in `storage.local` /
  `storage.session`, not globals.
- Firefox for Android throws on event filters it doesn't support (e.g.
  `tabs.onUpdated`'s `{ properties }`), and a top-level throw in `background.js`
  skips every listener after it. That broke 1.0.2 and 1.0.3. Add listeners with
  `listen()`. No real browser test here catches this; `makeBg(..., { android:
  true })` in the integration test fakes it, so keep those cases.
- Pause screen sizes are multiples of `--u` (viewport units), never plain px:
  phones lay out sites without a mobile viewport about 980px wide, which shrinks
  px-sized UI.
- New add-on files go in `content/`, `options/` or `icons/`. The release only
  looks for changes there, in `manifest.json` and in `background.js`.

Out of scope on purpose, don't add: schedules or time windows, per-site
settings, passwords, block sets, regex, keyword blocking, sync, and analytics
beyond the usage totals already there.

## Before opening a PR

```sh
npm ci && npx playwright install chromium   # first time, with a current Node LTS
npm run lint           # must be 0 errors / 0 warnings / 0 notices
npm test               # tests/*.test.js, in Chromium
npm run test:firefox   # real Firefox; needs Firefox installed
npx web-ext run        # try it in a temporary Firefox profile
```

Add or update tests for behavior changes. When the UI changes, update the README
and run `npm run screenshots` to regenerate `store/` (all at Galaxy S26 Ultra
size, 1440x3120, as the user asked). Neither test covers Android-only behavior,
so remind the user to try Android on a real phone.

## Limits of Claude cloud sessions

These were hit before, so don't retry them:

- Pushing tags (HTTP 403) and starting a workflow by hand ("Resource not
  accessible by integration") are refused. Neither is needed: merging any PR
  releases whatever is unreleased.
- A direct push to `main` may be blocked too. Use a PR.
- Mozilla's download hosts are blocked, so only CI can run the real Firefox
  test. Say so when reporting. Read the job log with
  `gh api repos/.../actions/jobs/<id>/logs`.

## To do

Only what's still open. Delete items when they're done.

For the owner:

- [ ] **Try the Android pause screen on a real phone.** It broke in 1.0.2 and
  1.0.3 and was fixed, but that hasn't been confirmed on a phone. Every site
  should say **Active**, a listed site in a new tab should pause, a minute after
  Continue should show in *Your usage*, and Nope should raise *turned back* and
  *saved*.
- [ ] **Branch ruleset.** `main` has no protection (checked 2026-12-13). In
  GitHub **Settings → Rules → Rulesets → New branch ruleset**, target the default
  branch and turn on **Restrict deletions**, **Block force pushes**, **Require a
  pull request before merging** and **Require status checks to pass** with **Lint,
  test, build** and **Real Firefox**. For PRs that merge themselves, also turn on
  **Settings → General → Allow auto-merge**.
- [ ] **Store screenshots.** Only 4 are up (checked 2026-12-13). Upload the 6
  under "Store listing" in Developer Hub → **Edit Product Page**.

For Claude:

- [ ] **Android coverage in CI** (ask first): run the add-on in Firefox for
  Android on an emulator. About 10 minutes a run, and can be flaky.
- [ ] **Turned back per day across the month** (ask first), if that's what
  "daily per month" meant. It was never answered; today and this month exist.
- [ ] **Watch the Real Firefox test for flakiness.** It flaked once because
  WebDriver only reads visible text and the card was still fading in. If it flakes
  again, find the cause rather than re-running.

## How it works

```
background.js          registers the pause script per site, visit logic, usage
content/pause.js       the pause screen: overlay, countdown, media, heartbeats
options/options.*      settings page, also the toolbar popup
options/shared.js      defaults and helpers for the background and settings page
icons/                 icon.svg is the source
store/, tools/         AMO screenshots and the script that makes them
docs/                  GitHub Pages site and design work
tests/                 npm test; tests/firefox/smoke.js is the real Firefox test
.github/               CI, release workflow and its scripts, Dependabot (weekly)
```

- **Permissions.** Each site's access (`*://*.site/*`) is requested when it's
  added and given back when it's removed. The background registers
  `content/pause.js` for each granted site at `document_start`, and re-syncs on
  every wake-up and whenever sites or permissions change. Without the `tabs`
  permission, Firefox hides the address of tabs on other sites, so a hidden
  address means the tab left.
- **Site status in settings.** **Active** is granted and registered (from
  `scripting.getRegisteredContentScripts()`; if that can't be read, granted sites
  just show Active), **Starting…** is a sync in flight, **Needs permission** isn't
  granted, and **Not active** is granted but still not registered after a sync.
- **Pause screen.** The script hides `<html>` with inline `!important` styles,
  which neither CSP nor site CSS can undo, pauses and mutes all media (shadow
  roots included), then asks the background whether this visit needs a pause. The
  overlay is in a closed shadow root.
- **Visits.** In *every time* mode, Continue sets a per-tab pass
  (`allow:<tabId>` in `storage.session`) that goes when the tab leaves the site or
  closes. In *away* mode, `active:<site>` in `storage.local` is refreshed every
  30 s and on visibility changes while a visible tab is on the site. Coming back
  with Back/Forward is a new visit.
- **Restarts.** Firefox clears `storage.session` when it quits, so reopened tabs
  ask again. At the start of a session the background marks tabs already on a
  listed site (`restored:<tabId>`); with *Also ask after Firefox restarts* off,
  the mark lets their first load through.
- **Switching back.** With *Also ask when I switch back* on, the page is hidden
  as soon as the tab is, and checked again (`reason: "return"`) when it's visible.
- **Usage.** `stats` in `storage.local` holds totals for today and this month
  (local time), which restart when the day or month changes, and all-time
  `allVisits`/`allMs`. "Saved" = turned back × (`allMs` ÷ `allVisits`). Stats from
  before 1.2.0 have no all-time fields, so the first update starts them from that
  month's. The all-time `turnedBack` counter is separate.
- **Time.** Each heartbeat reports the on-screen time since the last one as a
  stretch (`ms`, and `at`, when it ended), capped at 45 s for sleep and frozen
  timers. Nothing counts while the tab is hidden or the pause screen is up.
  `recent` holds the last two minutes' stretches so the same moment in two windows
  counts once, and only the part after midnight goes to the new day or month.

### Tests

The integration test runs the real background scripts in Node with a fake
`browser.*`, wired to the real `content/pause.js` in Chromium pages. The settings
test drives `options/options.html` with a similar fake. `SCREENSHOT_DIR=some/folder`
saves screenshots.

The real Firefox test packages the add-on, installs it in headless desktop Firefox
and walks the main journey through settings, pause, Continue and Nope on a site with
a strict CSP. What it works around:

- Permission dialogs are off (`extensions.webextOptionalPermissionPrompts`).
- Firefox refuses WebDriver navigation to `moz-extension://` pages, so settings
  opens from the privileged side (`gBrowser.addTrustedTab`). That needs
  geckodriver's `--allow-system-access`, through a `ServiceBuilder`; it can't be a
  Firefox argument. The `extensions.webextensions.uuids` pref fixes the address.
- `ShadowRoot.findElement` returns a plain promise: await it before using the
  element.

### On an Android phone (USB)

Turn on **USB debugging** in the phone's developer options, and **Settings → Remote
debugging via USB** in Firefox. Then:

```sh
adb devices   # note the device id
npx web-ext run -t firefox-android --android-device <id>
# several Firefox builds installed? add --firefox-apk org.mozilla.firefox
# (or org.mozilla.fenix for Nightly)
```

The add-on goes away when you stop `web-ext`.

### Manual checklist

1. Add `reddit.com` → permission prompt → **Active** → open it → the pause screen covers the page, without Continue.
2. Switch tabs mid-countdown, wait, come back → the number didn't move.
3. Countdown ends → Continue fades in → tap it → page, video and audio come back. Browsing on or reloading doesn't ask again. A new Reddit tab does.
4. In that tab, go to another site and back to Reddit → it asks again.
5. Open a Reddit link from another site → **Nope** → you're back on that site. Open Reddit in a fresh tab → **Nope** → the tab closes. The counter goes up.
6. *Away* mode, 1 minute: gone for longer → it asks. Back sooner → it doesn't.
7. `old.reddit.com` is covered. Remove `reddit.com` → no more pauses.
8. Restart Firefox with Reddit open (*every time* mode) → it asks again. With *Also ask after Firefox restarts* off, it doesn't.
9. *Also ask when I switch back* on: continue into Reddit, switch tabs, come back → it pauses, and Nope closes the tab.
10. Switch **Theme** → settings and the next pause screen follow.
11. Continue and stay a minute → *Your usage* shows 1 visit and about 1m. Nope adds 1 *turned back*, not a visit, and *saved* shows about 1m. *Show on the pause screen* on → the next pause shows visits and time.
12. **Pause screen size** Small and Huge → the next pause follows, just as big on old.reddit.com (no mobile viewport) as on www. Rotate the phone → it still fits.
13. Deny a site's permission → **Needs permission · tap to grant** → tap and allow → **Active**. A row that stays **Not active · tap to fix** after a tap is a bug.

## Releasing

Second Thought is listed on addons.mozilla.org (AMO), which signs it and updates
users automatically.

`ci.yml` runs on every PR into `main`: **Lint, test, build**, whose summary says
which version merging will release (the zip is under **Artifacts**), and **Real
Firefox**. `release.yml` runs on every push to `main`, where `release-plan.sh` picks:

- **release**: the add-on differs from the latest `v*` tag. It runs CI again
  (without Real Firefox), picks the version, tags the commit, creates a GitHub
  Release with the zip and submits it to AMO. Mozilla reviews it and emails the
  user.
- **store**: nothing new, but the latest release has no `amo-submitted.txt`, so
  its store step failed. It resubmits that version; "already exists" counts as
  submitted.
- **none**: only the README, tests or other files that aren't packaged changed.

If only the store step fails (say Mozilla wants a new agreement accepted), fix the
cause and re-run the failed job, or merge the next change. To run a release by hand,
use **Actions → Release → Run workflow** on desktop github.com; the mobile app
doesn't have it.

**Versions.** The release is the latest tag plus one patch (`1.0.3` → `1.0.4`),
unless `manifest.json` is above the latest tag, which is then used as is. So for a
feature release, set e.g. `"version": "1.1.0"` in the PR. The version is stamped into
the zip and not committed back, so `manifest.json` can lag behind; **the git tags are
the source of truth** (`git fetch --tags && git tag --list 'v*'`). AMO needs every
version to be higher than the last, which this guarantees.

**AMO keys** (already set up): Developer Hub → **Tools → Manage API Keys**, stored as
the GitHub Actions secrets `AMO_JWT_ISSUER` and `AMO_JWT_SECRET`. Without them,
releases still get a GitHub Release; upload its zip by hand.

### Signing a private copy

To use a build before it's approved, sign an **unlisted** copy, which takes a few
minutes and no review. Give it a version between the last release and the next (e.g.
`1.0.3.1`) and don't commit that:

```sh
npx web-ext sign --channel=unlisted --api-key=$AMO_JWT_ISSUER --api-secret=$AMO_JWT_SECRET
```

Install the `.xpi` from `web-ext-artifacts/`:

- **Desktop:** `about:addons` → ⚙ → **Install Add-on From File…**
- **Android:** copy it to the phone. In **Settings → About Firefox**, tap the logo 5
  times, then use **Settings → Install extension from file**. Some users report the
  option missing below Android 10.

It has the same add-on ID as the store version, so installing that later replaces it
and keeps your settings.

### Store listing

Developer Hub → your add-on → **Edit Product Page**. Categories: *Privacy & Security*
and *Social & Communication*. License: MIT. Support: the repo's Issues page. Privacy
policy: not needed, since the add-on collects nothing and the manifest declares
`data_collection_permissions: none`. "Do you use code generators, minifiers,
bundlers…?": **No**.

Screenshots, from `store/`, in this order: `pause-phone-light.png`,
`pause-continue-phone-light.png`, `pause-usage-phone-dark.png`,
`settings-phone-light.png`, `settings-phone-dark.png`,
`settings-usage-phone-light.png`.

**Summary** (AMO limit: 250 characters):

> Makes you stop and think before opening the sites that eat your time. A short countdown and one simple question: is this really needed? No permission warnings, no access to your tabs, and nothing leaves your device.

**Description** (in the developer's voice; edit freely):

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
> It doesn't collect anything. No account, no tracking, no ads. There are no permission warnings when you install it, and it can't see your tabs or your history: it only gets access to the sites you add. It saves your settings, your visit and time totals, and when you were last on your sites, and all of that stays in Firefox on your device. Nothing is saved from private windows.
>
> Works on Firefox for Android and desktop.

**Notes to reviewer:**

> No build step, no remote code, no third-party libraries; all files are hand-written and unminified. Permissions: only `storage` (settings) and `scripting` (registers the content script only for sites the user adds); no `tabs` permission. Tab URLs are only visible for sites the user granted, which is all the add-on needs: a tab whose URL is hidden has left the user's sites. Host access is requested per site at runtime via `optional_host_permissions`; nothing is requested at install. No data leaves the browser (`data_collection_permissions: none`). Settings, a per-site "last active" time, usage totals (today, this month, all time) and the last few minutes' on-screen stretches are kept in `storage.local`; nothing from private windows is written there (private tabs only get an in-memory per-tab pass in `storage.session`). The pause screen is user-configured and only closes a tab or goes back when the user taps "Nope".
>
> To test: open the toolbar popup, add `example.com`, allow the permission, then open https://example.com. A pause screen appears; "Continue" shows after 10 seconds. No account or credentials needed.
