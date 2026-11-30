# Second Thought: notes for Claude

Firefox MV3 add-on (desktop + Android) that shows a pause screen before
distracting sites. Plain JS/HTML/CSS. No build step and no runtime
dependencies. `package.json` lists dev tools only (Playwright, web-ext).
The README has the full user-facing docs; this file covers how to work on
the repo.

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

- `.github/workflows/ci.yml`: on PRs into `main` (and when called by
  release). Runs `npm ci`, `npx playwright install --with-deps chromium`,
  `npm run lint` (warnings are errors), `npm test`, `npm run build`. The
  PR run's summary says which version merging will release. The zip is
  under Artifacts.
- `.github/workflows/release.yml`: on every push to `main`, or manual
  **Run workflow**. Skips if the add-on paths match the latest tag.
  Otherwise re-runs CI, picks the version, builds,
  `gh release create vX.Y.Z --target <sha>` (this creates the tag), then
  `web-ext sign --channel=listed` if the `AMO_JWT_ISSUER` /
  `AMO_JWT_SECRET` secrets exist (they do; 1.0.2 was submitted this way).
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
- No Firefox here (Mozilla download hosts are blocked). Tests run in
  Chromium; say so when reporting, and remind the user to try it in Firefox
  with `npx web-ext run`.

## Before opening a PR

```sh
npm ci && npx playwright install chromium   # first time
npm run lint      # must be 0 errors / 0 warnings / 0 notices
npm test          # tests/*.test.js; all must pass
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
- Commits and PRs must not mention model names or IDs.
