# AGENTS.md

**Last audited:** 2026-11-06, commit `5240e70`, branch `master`.

Personal collection of browser userscripts (Tampermonkey / Violentmonkey / ScriptCat), published from `master` to GitHub, Greasy Fork and OpenUserJS. Remote: `https://github.com/crazyrabbit0/UserScripts`, single branch `master`, no build step.

## Layout

- `<Site> - <Feature>.user.js` at the root: one self-contained script per file, installed exactly as committed. `@name` equals the file name without `.user.js`.
- `README.md`: scripts table (version, sites, description, Install · Greasy Fork · OpenUserJS links). `CONTRIBUTING.md`: header template and change checklist.
- `.github/workflows/lint.yml`: on push to `master` and PRs, runs ESLint (`eslint.config.mjs`, browser + greasemonkey globals, `no-unused-vars` is a warning), `.github/scripts/check-headers.mjs` and the tests.
- `.github/workflows/release.yml`: on push to `master` touching `*.user.js` (or manual dispatch), creates a `YYYY.M.D-tHHMMSS-<shortSha>` GitHub Release (UTC time, SemVer-valid so `/releases` sorts it newest first) marked **Latest** with all scripts uploaded as lowercase hyphenated `.user.js` assets (`.github/scripts/release-meta.mjs` and `prepare-release.mjs`) so `releases/latest/download/<slug>.user.js` stays current and preserves old release download counts.
- `tests/<script>.test.mjs`: `node:test` + jsdom tests that load the committed script into a simulated page, plus `tests/release-tooling.test.mjs` for release slugs, notes and header validation.
- `.github/ISSUE_TEMPLATE/`: bug form (dropdown lists every script by name) and feature form; blank issues stay enabled for the scripts' `@supportURL` links.
- `.gitattributes` forces LF; `.gitignore` covers `.vscode` and `.omo/`.
- Flat repo: no `package.json`, no subdirectory AGENTS.md. Verification is ESLint, the header check, the tests and a manual run in a userscript manager on the matched site.

## Script map

| Script | `@run-at` | How it works |
|---|---|---|
| Ant1+ - Better Player | document-idle | Adds a Shaka Player overlay (uses `@require` for `shaka-player@4.12.5`) with resume points, hash navigation, episode navigation, track/speed/quality controls, PiP, Media Session, prefetch, theater mode and draggable panel. |
| Distill - Simulate Tab Visibility | document-start | Redefines `document.hidden`/`visibilityState`, fakes rAF with `setTimeout`, restores originals on the first real `visibilitychange`. |
| MEGA TV - Episode Navigation | document-idle | `fetch`es the show page (same-origin) to find neighbour episodes; injects buttons + Left/Right keys. Logs with `[mega-prevnext]`. |
| Narto Drama - Bypass Ads | document-start | Intercepts the premium check and spoofs VIP status. |
| YouTube - Sort Playlist by Duration | document-idle | Reads the whole playlist through `youtubei/v1/browse`, saves the fewest needed moves through `browse/edit_playlist`, checks the saved order and assigns the fresh answer to the list element's `data`; it reloads only when the rows do not follow. The old order stays in `localStorage` per account for Undo. Without `canReorder` it sorts the page only: CSS `order` on playlist pages, sorted panel `data` plus `yt-playlist-manager.setAutoplayRenderer` on `/watch`, so autoplay follows. No buttons for endless Mixes. |
| YouTube Music - Mark All Podcast Episodes as Played | document-start | `MutationObserver` waits for the podcast list, then adds a button that clicks through unplayed episodes. |
| YouTube Playlist AutoPlay | document-start | Polls until player elements exist, then `MutationObserver`s on progress/ended to advance the playlist. |
| YouTube Remove Important Notifications | document-start | Debounced `MutationObserver` on the notification panel re-sorts items chronologically. |

All use `@grant none` and an IIFE; none use `GM_*` or `unsafeWindow` and only `Ant1+ - Better Player` uses `@require` (`shaka-player@4.12.5`).

## Header rules

- Required keys (CI fails without them): `@name`, `@namespace https://github.com/crazyrabbit0`, `@version`, `@description`, `@author CrazyRabbit`, `@match`, `@grant`, `@license GPL-3.0-or-later; http://www.gnu.org/licenses/gpl-3.0.txt`, `@copyright <year>+, CrazyRabbit (https://github.com/crazyrabbit0)`, `@homepageURL`, `@supportURL`, `@downloadURL`, `@updateURL`. Add `@icon` (Google favicon service) too.
- `@downloadURL` is `https://github.com/crazyrabbit0/UserScripts/releases/latest/download/<slug>.user.js` (using `slugForScript` from `.github/scripts/release-meta.mjs`: lowercase ASCII hyphenated stem, avoiding GitHub dot-rewriting of spaces and `+`) so fresh installs and version bumps count as GitHub Release downloads. `@updateURL` stays on `https://github.com/crazyrabbit0/UserScripts/raw/master/<encodeURIComponent(file name)>` (`raw/refs/heads/master/` and `encodeURI` for `+` also pass) so polling for version checks does not inflate release download counts. `@supportURL` is the prefilled `issues/new?...&title=<encoded name>%20-%20Issue` link.
- Copy the full template from `CONTRIBUTING.md`; follow the key order of the newest scripts.
- Header value column differs by age: newer scripts (Distill, MEGA TV, Narto) align values at column 18 (`// @name         `), the YouTube ones at column 21. Match the file you edit; don't realign untouched headers.
- Code indent also differs (2 spaces in Distill/MEGA TV, 4 elsewhere); keep each file's own style, no repo-wide formatter.

## Changing or adding a script

1. Bump `@version` on every change; managers and both mirror sites only update when it increases.
2. Keep the README row in sync (version, sites, description). A new script needs a README row and a new option in `.github/ISSUE_TEMPLATE/bug_report.yml`.
3. Check locally from a temp copy so no `node_modules` lands in the repo: `npm install --no-save --no-package-lock eslint@9 @eslint/js@9 globals@16 jsdom@26`, `npx eslint "*.user.js"`, `node .github/scripts/check-headers.mjs`, `node --test --test-timeout=120000 "tests/*.test.mjs"` (Node 22, which CI uses, applies that limit to the whole file, not to each test).
4. Commit style: Conventional Commits with a scope per script, e.g. `feat(megatv): ...`, `docs: ...`, `ci: ...`. One script per commit.
5. After a push, confirm the Lint run: `gh run list -R crazyrabbit0/UserScripts --commit <sha>`.

## Publishing

- **Existing scripts update everywhere on push:** GitHub webhooks to Greasy Fork (`greasyfork.org/en/users/1223018-crazyrabbit0/webhook`) and OpenUserJS (`openuserjs.org/github/hook`) are active since 2023, and Greasy Fork also polls each script's sync URL.
- **A new script must be imported once on each site** (account `crazyrabbit0` on both):
  - Greasy Fork: `https://greasyfork.org/en/import`, paste the raw GitHub URL, language JavaScript, sync type Automatic.
  - OpenUserJS: `https://openuserjs.org/user/add/scripts` → Import Script from GitHub → `crazyrabbit0/UserScripts` → Import on the file. Page URL is `https://openuserjs.org/scripts/crazyrabbit0/<name with spaces as _>`.
  - Both need the user's login: drive the user's own Chrome with the `browse` skill, or a Playwright window where the user signs in (see the `headed-login` skill).
- Then add both links to the script's README row.

## Gotchas

- `@description` may contain non-ASCII (Greek in the MEGA TV script); edit with the Edit/Write tools, not PowerShell 5 string handling, which mangles BOM-less UTF-8.
- Working-tree `.user.js` files may show `w/crlf` (`core.autocrlf=true`) while the index is LF; `.gitattributes` normalizes on add, so `git ls-files --eol` must show `i/lf` before committing.
- `check-headers.mjs` reads only the first value of each key and only `.user.js` files in the repo root; a script in a subfolder is silently skipped.
- Updating `@downloadURL` / `@updateURL` on an already-published script needs a `@version` bump so existing installs pull the new URLs; never upload with `--clobber` to an existing release tag, or GitHub resets that asset's `download_count` to `0`.
- `release.yml` runs on push to `master` when `*.user.js` changes and attaches every script (not only changed ones) under its slug because GitHub's `/releases/latest/download/` only serves assets from the single Latest release.
- Release tags are SemVer on purpose: date parts have no leading zeros and the UTC time block starts with `t` (e.g. `2026.12.28-t111854-91cbfe7`), so GitHub's same-day SemVer ordering puts them above earlier hex-sha tags such as `2026.12.28-fad9cc9`; a numeric-only time block would rank below them.
- Sum cumulative GitHub downloads across all releases with `gh api repos/crazyrabbit0/UserScripts/releases --paginate`.
- The global `one-line-comments` plugin exempts `*.user.js`, since userscript headers are stacked `// @key` lines by design.
- YouTube renders Watch Later rows as `ytd-playlist-video-renderer` but public playlists as `yt-lockup-view-model` without a `setVideoId`, so a public playlist cannot stand in for a reorderable one in a test.
- In a fresh Playwright profile, open a YouTube playlist page and reject cookies there before a `/watch` page: the consent dialog on `/watch` leaves a backdrop that blocks every click.
- Narto Drama - Bypass Ads circumvents a site's ad gate; Greasy Fork allows it only because its description says so plainly. Keep descriptions accurate.
