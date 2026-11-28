# Muny — build status

This file plus `git log` is the complete state of the build. The spec is
[`docs/BUILD_BRIEF.md`](docs/BUILD_BRIEF.md). To resume: read this file and `git log -15`, take the
first unchecked milestone item, build it, verify it the way a user would, commit, push, update
this file. A box is checked only with evidence beside it.

Last updated: 2026-11-28. The current release is **Muny 1.1.0** (AI that runs on this computer, free: a built-in Qwen3 1.7B model run by llama.cpp, downloaded on request; LM Studio and Ollama; Anthropic as an option): https://github.com/yzyfw6m92g-a11y/muny/releases/tag/v1.1.0. Before it, 1.0.1 (names of several words; company names) and the rename to **Muny** (see Decisions), released as **Muny 1.0.0**: https://github.com/yzyfw6m92g-a11y/muny/releases/tag/v1.0.0.

## Milestones

- [x] **1. Setup** — toolchain, scaffold, git, public repo, CI skeleton, `STATUS.md`.
      _Evidence: Rust 1.100 via rustup; https://github.com/yzyfw6m92g-a11y/muny is public; first CI run
      45950669863 green (lint, types, tests on macOS + Windows, debug builds on both)._
- [x] **2. Engine core** — arithmetic, precision, variables, golden-corpus harness.
      _Evidence: `npm run test:engine` → 688 tests pass; `packages/engine/test/golden.txt` holds 739
      cases; `test/sheet.test.ts` proves incremental re-evaluation; `test/perf.test.ts` keeps a
      keystroke in a 500-line sheet under 8 ms._
- [x] **3. Sheet UI and design system** — editor, result column, tokens, themes, fonts, title bar.
      _Evidence: real debug build driven by `scripts/selftest.mjs` — web-view snapshot
      `docs/evidence/m3-sheet-debug-build-macos.png` (reviewed); traffic lights measured at
      top 15 px, height 14 px in the 44 px title bar (centred). `npm run test:visual` → 18 passed:
      sheet (macOS and Windows layouts) and sidebar search, light and dark, WebKit vs Chromium,
      geometry within 1 px and under 1.5 % differing pixels
      (`docs/evidence/m3-sheet-windows-layout-chromium.png`). `apps/desktop/tests/tokens.test.ts`
      → 72 colour pairs meet WCAG AA in both themes._
- [x] **4. Engine breadth** — percentages, units, currencies, dates and time zones, bases,
      aggregates, functions, finance helpers.
      _Evidence: corpus sections percentages, bases and bitwise, length … css units, currency
      formatting/conversion, live prices, dates, times and zones, finance all pass (same test run).
      Done ahead of milestone 3 — see Decisions._
- [x] **5. Solver.**
      _Evidence: corpus section "solver" (51 cases) passes: linear (`solve 2x + 3 = 11` → `x = 4`),
      quadratic (`x = 2, x = 3`), cubic and quartic, exact fractions (`x = 1/3`), linear systems
      across lines and on one line, numeric with ≈ (`solve cos(x) = x` → `x ≈ 0.7391`), periodic
      equations (six roots nearest zero, poles rejected), `for <var>`, user functions expanded._
- [x] **6. Live prices** — providers, cache, staleness UI, settings.
      _Evidence, all from the real debug build driven by `scripts/selftest.mjs`:_
      _(a) fresh profile, no key, no setup — `sum in USD` → `$1,760.39` and `100 USD in EUR` →
      `€91.27` (ECB via Frankfurter), `1 BTC in USD` → `$59,377.44` (Coinbase), `AAPL` → `$358.04`,
      `10 AAPL + 5 MSFT in EUR` → `€5,509.00`, `S&P 500` → `7,236.77` (Yahoo Finance, market open)
      (`docs/evidence/m6-live-prices-keyless.txt`)._
      _(b) the same profile with the network unreachable and a forced refresh — every live value
      is the saved one marked stale, including `prev / 3`, which depends on one
      (`docs/evidence/m6-live-prices-offline.txt`)._
      _(c) the stock feed switched off in Settings: the three lines say "Stock and index prices
      are switched off" at once, currencies carry on; switched on again, prices return
      (`docs/evidence/m6-stock-feed-switch.txt`, plan `tests/selftest/stocks.json`, part of
      `scripts/e2e.mjs`)._
      _(d) hover card: "Apple Inc. — Yahoo Finance · 10:22 (just now) · market open"; an earlier
      card on `10 AAPL + 5 MSFT in EUR` is in `docs/evidence/m6-hover-card.json`._
      _(e) Settings → Live data: refresh interval, the Yahoo switch with what the feed is, the
      provider choice, three key fields that save to the keychain._
      _(f) when the feed stops answering: saved prices marked out of date, and after a second
      failed refresh a quiet notice suggesting a key (behaviour tests "a feed that stops answering
      …" in WebKit and Chromium; screen `stock-feed-down`)._
      _(g) 17 Rust tests against recorded provider responses run in CI on macOS and Windows.
      Share prices are asked for once a minute at most, every ten minutes for a closed market,
      four lookups at a time, with back-off when a provider says "too many requests"._
- [x] **7. LLM assist.** Built as §5.6 asks, and verified as far as it can be without an API
      key (see _Needs user_).
      _Evidence: `docs/evidence/m7-ai-assist.txt` and `…-debug-build-macos.png` — the real debug
      build against a local stand-in for the Anthropic API (`scripts/llm-mock.mjs`):
      `tip 18% on $64.50 split 3 ways` shows "AI read as: ($64.50 + 18%) / 3" and `$25.37`;
      `monthly payment on 400k at 6.5% over 30 years` → `$2,528.27`; `what's half of the rent` →
      `rent / 2` → `$725.00`; Tab replaces the line with the expression. Two answers that
      contained numbers nobody typed (`3 * $0.79`, `100 * 0.92`) were thrown away; a refusal and a
      "can't translate" show nothing; a 529 was retried; an account without the refusal-fallback
      beta gets the same requests without it. The recorded requests show exactly one line plus
      variable names per request, a byte-identical cached system prompt, low effort, structured
      output, and no sampling parameters._
      _Tests: 10 Rust tests on request and response shapes (`src-tauri/src/llm.rs`), 12 engine
      tests on the number check and translated lines (`packages/engine/test/assist.test.ts`),
      every example in the model's instructions run through the engine
      (`apps/desktop/tests/prompt.test.ts`), and 14 behaviour checks in WebKit and Chromium
      (`tests/visual/behaviour.spec.ts`): Tab and click take the reading, only names are sent,
      nothing is sent without a key or with the switch off._
- [x] **8. App shell** — documents, search, export, keypad, quick entry, tray, shortcuts, settings,
      onboarding sheet.
      _Evidence: `scripts/e2e.mjs` drives the real app through five plans and checks about 70
      facts; CI run 45991234937 ran it on a macOS and a Windows runner, both green. It covers:
      sheets created, renamed, duplicated, pinned and deleted, and saved as `.txt` files; search
      across sheets; the three copy actions; export to text, Markdown, CSV and PDF; every keypad
      layout typing into the sheet (`sin(30°) + ln(e)` → `1.5`, `0xFF AND 0b1010` → `10`, …);
      the tray icon; quick entry (typed, answered, Enter copied `$151.46`, window gone); closing
      to the tray; launch at login switched on and off (`afterEnable: true`, `afterDisable:
false` on both systems); and on Windows a real press of the global shortcut opening quick
      entry. Screens photographed on the runners: `docs/evidence/ci-windows-main-window.png`,
      `ci-windows-quick-entry.png`, `ci-windows-settings.png`, `ci-macos-main-window.png`,
      `ci-macos-quick-entry.png`. The same flows through the real buttons and menus, in WebKit and
      Chromium: 40 behaviour checks (`tests/visual/behaviour.spec.ts`), including shortcuts with
      ⌘ and with Ctrl._
- [x] **9. Brand** — logo, icon set, installer art, README visuals.
      _Evidence: `scripts/gen-brand.mjs` derives everything from `brand/logo.svg`: icons for both
      systems, the menu-bar template, the disk-image background
      (`src-tauri/installer/dmg-background.tiff`, both resolutions), the Windows installer header
      and sidebar, and the README banner (`brand/banner.png`). Seen in place: the `=` tile in the
      Windows taskbar and the template icon in the macOS menu bar (the two CI screenshots above);
      the small sizes in `brand/preview-small-sizes.png`. From the release rehearsal (run
      46024677406, release builds): the disk image window with its background, the app and the
      Applications shortcut in place (`docs/evidence/ci-macos-disk-image-window.png`), the app
      in the Dock and its template icon in the menu bar
      (`docs/evidence/ci-macos-release-app-in-dock.png`), and the Windows installer's first two
      pages with the sidebar and header art (`ci-windows-installer-welcome.png`,
      `ci-windows-installer-location.png`)._
- [x] **10. Ship** — release workflow, updater, signing path, `v1.0.0`.
      _Evidence: https://github.com/yzyfw6m92g-a11y/muny/releases/tag/v1.0.0 — published by the
      release workflow (run 46041058969) from tag `v1.0.0` on `aaadf22`: `Muny_macOS_universal.dmg`
      (8.4 MB, `x86_64 arm64`), `Muny_Windows_x64-setup.exe` (3.5 MB), the update archive and
      its signature, `latest.json` and `SHA256SUMS.txt`, with notes from CHANGELOG and the
      first-launch steps. Both release builds passed `scripts/e2e.mjs` on the runners before
      anything was published. Signing path: Developer ID secrets are used when present; today
      the macOS build is ad-hoc signed and both platforms document the first launch. The updater
      was rehearsed before release (`docs/evidence/m10-update-rehearsal.txt`)._
- [x] **11. Polish and full verification** — walk the definition of done end to end, fix what
      turns up, cut `v1.0.1`.
      _Evidence: the walk found and fixed a window that reappeared after being closed to the
      tray, stock prices that needed setup (now on by default, the user's decision), and
      phrasings the calculator could read itself (`2 to the power of 10`, `half of 250`,
      `unix 1700000000`). 1.0.1 is published
      (https://github.com/yzyfw6m92g-a11y/muny/releases/tag/v1.0.1, run 46044867378) and the
      installed 1.0.0 updated itself to it (box below)._

## Definition of done

- [x] Every line of the §1 sheet gives the right result in the installed app.
      _Evidence: `docs/evidence/m11-installed-1.0.0-acceptance.txt` and the app's own snapshots
      (`m11-installed-1.0.0-sheet-top.png`, `…-sheet-bottom-hover.png`): all 36 lines in
      `/Applications/Muny.app` 1.0.0, live values from ECB, Coinbase and Yahoo Finance with no
      setup. The three plain-English lines were read through the local stand-in for the AI API;
      against the real API they wait for the user's key._
- [x] Golden corpus (300+ cases) passes in CI on macOS and Windows.
      _Evidence: run 45980340059 — "Tests (macos-latest)" and "Tests (windows-latest)" green;
      `packages/engine/test/golden.txt` now holds more than 800 cases (775 engine tests in all)._
- [x] FX, crypto, a stock and an index each resolve with no API key; going offline shows cached
      values marked stale; hover shows source and time.
      _Evidence: milestone 6 (a), (b) and (d): all four kinds resolve on a fresh profile with no
      key and no setup._
- [x] With an API key, plain-English lines resolve through a visible interpreted expression; with
      no key the app works fully and the feature is cleanly off.
      _Evidence: milestone 7. "With an API key" is shown against a stand-in for the API, as §13
      allows; the smoke test against the real API is waiting for the user's key._
- [x] Solver handles linear, quadratic, polynomial, linear systems, and a numeric case.
      _Evidence: corpus section "solver" (51 cases) green in CI on both platforms; in the real app
      `solve 2x + 3 = 11` → `x = 4` and `solve x^2 - 5x + 6 = 0` → `x = 2, x = 3`._
- [x] Keypad works in Basic, Scientific and Programmer layouts.
      _Evidence: milestone 8 — ten keypad lines across the three layouts, in the real app on both
      systems, and the same keys clicked in both web engines._
- [x] Multiple sheets, autosave, search, export, quick entry, tray, settings and shortcuts all work.
      _Evidence: milestone 8._
- [x] The `=` icon appears correctly in the Dock, the Windows taskbar and installer assets, the
      tray, and the README, and is legible at 16 px.
      _Evidence: Dock and menu bar — `docs/evidence/ci-macos-release-app-in-dock.png`; Windows
      taskbar — `ci-windows-main-window.png`; installers — `ci-macos-disk-image-window.png`,
      `ci-windows-installer-welcome.png`; README — `brand/banner.png`; 16 px —
      `brand/preview-small-sizes.png`. The Windows tray icon exists (end-to-end check `tray:
true` on the runners) but Windows 11 puts new tray icons in the overflow menu, so it is not
      in the screenshots._
- [x] Cross-engine visual tests pass for all key screens in light and dark.
      _Evidence: 12 screens (sheet on both layouts, sidebar search, live-price hover, AI reading,
      three settings panes, shortcuts, keypad, stock-source prompt, quick entry) × light and dark,
      WebKit against Chromium: layout within 1 px, under 1.5 % of pixels differing. Green in CI
      ("Visual parity", run 45991234937); screenshots are uploaded as the `visual-parity`
      artifact._
- [x] The release build is installed in `/Applications` on this Mac, launches from Spotlight, and
      its screenshots have been reviewed.
      _Evidence: downloaded from the README's link, checksum verified, copied from the disk image
      to `/Applications/Muny.app`; Spotlight returns exactly that path (version 1.0.0); launched
      by name through Launch Services, the same route as a Spotlight result, it ran from
      `/Applications` and set up `~/Muny`. Screens reviewed: the app's own snapshots above, and
      the release builds photographed on the runners (Dock, menu bar, disk image window). No
      screenshot of this Mac's own screen: Screen Recording is not granted to this session._
- [x] The public repo has a complete README, license and green CI.
      _Evidence: https://github.com/yzyfw6m92g-a11y/muny — README with banner, screenshots,
      examples, downloads, first-launch steps, building from source, privacy, data sources and
      the state of the AI latency measurement; `LICENSE` (MIT, detected by GitHub);
      `CHANGELOG.md`, `CONTRIBUTING.md`, `ROADMAP.md`, `THIRD_PARTY_NOTICES.md`, issue
      templates. CI run 46046088069 on `d57766a`: all six jobs green._
- [x] Release `v1.0.0` is published with a macOS universal `.dmg`, a Windows installer and
      checksums; the downloaded macOS artifact installs and launches.
      _Evidence: milestone 10 and the installed-app boxes above. Both README download links
      answer with the release files; the disk image matched `SHA256SUMS.txt`._
- [x] Auto-update from `v1.0.0` to `v1.0.1` is confirmed on macOS.
      _Evidence: `docs/evidence/m11-auto-update-macos.txt` — the installed 1.0.0, started
      normally on this Mac, installed 1.0.1 by itself within about 8 seconds; restarted, it
      reports 1.0.1 and reads `unix 1795791600`, which only 1.0.1 can. Also on CI runners
      (workflow "Update check", run 46049103366): a macOS runner and a Windows runner each
      installed the published 1.0.0, which then updated itself to 1.0.1 ("Installed after the
      update: 1.0.1" on both)._
- [x] `STATUS.md` is current, with anything unverified and everything under _Needs user_ stated
      plainly.

## Decisions

| Date       | Decision                                                                                                                                                                                                                                                                                                                                       | Reason                                                                                                                                                                                                                                                                                                                                  |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-27 | Stack as recommended: Tauri 2 + TypeScript + Vite + CodeMirror 6; UI in Preact with signals.                                                                                                                                                                                                                                                   | Small download, instant start; Preact keeps the webview bundle light and the code familiar.                                                                                                                                                                                                                                             |
| 2026-11-27 | npm workspaces (`packages/engine`, `apps/desktop`), no pnpm.                                                                                                                                                                                                                                                                                   | npm 11 is already installed; one fewer tool for contributors.                                                                                                                                                                                                                                                                           |
| 2026-11-27 | TypeScript pinned to 6.0.x, not 7.                                                                                                                                                                                                                                                                                                             | `typescript-eslint` 8 does not yet support the TS 7 native compiler.                                                                                                                                                                                                                                                                    |
| 2026-11-27 | App name, identifier and version live in `app.config.json`; `scripts/sync-app-config.mjs` rewrites every derived file and CI fails if they drift.                                                                                                                                                                                              | Makes a rename a one-line change, as the brief asks.                                                                                                                                                                                                                                                                                    |
| 2026-11-27 | Commits use the GitHub no-reply address and the licence names "The Muny contributors".                                                                                                                                                                                                                                                         | The repo is public; keeps the owner's personal name and email out of it.                                                                                                                                                                                                                                                                |
| 2026-11-27 | Accent colour is "Iris" violet `#6D56EF` (lighter tint on dark, darker shade on light).                                                                                                                                                                                                                                                        | Clearly distinct from notepad-calculator green and Calculator orange; passes AA in both themes.                                                                                                                                                                                                                                         |
| 2026-11-27 | Icons are redrawn per size with pixel-snapped geometry (`scripts/gen-brand.mjs`) instead of downscaling one bitmap.                                                                                                                                                                                                                            | Keeps the two bars crisp at 16 px.                                                                                                                                                                                                                                                                                                      |
| 2026-11-27 | Default sheets folder will be `~/Muny` (user-choosable).                                                                                                                                                                                                                                                                                       | `~/Documents` triggers a macOS permission prompt that an ad-hoc-signed app would re-trigger after every update.                                                                                                                                                                                                                         |
| 2026-11-27 | Prices: FX from the ECB via Frankfurter, then Coinbase, then currency-api; crypto from Coinbase. Stocks and indices from Yahoo Finance's public chart endpoint, or from the user's own key (Finnhub, Twelve Data, Alpha Vantage), which is used first.                                                                                         | No keyless stock source both works and allows it: Stooq now serves a JavaScript wall, and Yahoo's terms forbid automated access. See the next row for who decided what.                                                                                                                                                                 |
| 2026-11-27 | **The user's decision:** stock and index prices are on by default through Yahoo's unofficial feed (asked "Should stock prices need a one-click opt-in, or be on by default?", the user answered "On by default"; relayed by the main session). It replaces the earlier opt-in.                                                                 | The brief asks for prices out of the box. This is a deliberate exception to the brief's own rule about respecting providers' terms, so the app says plainly what the feed is (Settings, About, README), lets the user switch it off, asks it as rarely as it can, and fails soft to saved prices and then to a suggestion to add a key. |
| 2026-11-27 | **The user's decision:** the app is renamed **Muny** (from the working name Numy, one letter from the existing app Numi). The repository became `yzyfw6m92g-a11y/muny`, the identifier `io.github.yzyfw6m92g-a11y.muny`, and Muny is released as a fresh 1.0.0: the Numy 1.0.0 and 1.0.1 releases and tags were deleted at the user's request. | The user's choice. Files in `docs/evidence/` from before the rename keep the old name: they record what those builds did. The updater key is unchanged; it is backed up as `~/.tauri/muny-updater.key` and on the user's NAS.                                                                                                           |
| 2026-11-27 | Evidence comes from a self-test mode (`APP_SELFTEST_DIR`) that drives the real build and snapshots its web view, not from OS screenshots.                                                                                                                                                                                                      | This session has no Screen Recording permission; the mode also runs on CI and never touches the user's data.                                                                                                                                                                                                                            |
| 2026-11-27 | A calculation carries on after a conversion: `120 EUR in USD + 15%`, `5 km in m - 2 km`.                                                                                                                                                                                                                                                       | It was an error before, and it is the first thing typed into quick entry.                                                                                                                                                                                                                                                               |
| 2026-11-27 | Hover shows 10 significant digits for values worked out from live prices (20 for exact arithmetic).                                                                                                                                                                                                                                            | A quote is good to a handful of digits; the rest of the quotient is noise.                                                                                                                                                                                                                                                              |
| 2026-11-27 | The editor and the settings pane always reserve their scrollbar's width.                                                                                                                                                                                                                                                                       | WebKit and Chromium disagree about when a styled scrollbar takes space; reserving it keeps the two identical.                                                                                                                                                                                                                           |
| 2026-11-27 | Quick entry: `Alt+Shift+N` by default (changeable), a 640×88 window in the upper middle of the screen the pointer is on.                                                                                                                                                                                                                       | Does not collide with common system or app shortcuts on either platform.                                                                                                                                                                                                                                                                |
| 2026-11-27 | A translated line is calculated by the engine in the line's place (`EvalEnv.translate`), and the reading is checked first: every number in it must appear in the user's line, as figures or as words.                                                                                                                                          | Makes "the model never calculates and never invents a number" something the code enforces, not something the prompt hopes for.                                                                                                                                                                                                          |
| 2026-11-27 | Requests to Claude Opus 5.5 and Sonnet 5.5 opt in to Anthropic's server-side refusal fallback (`fallbacks: "default"`); if the account lacks that beta the app drops it and carries on.                                                                                                                                                        | Anthropic's guidance for these models: a declined request is retried on another Claude model instead of failing. Haiku 5.5 has no such fallback.                                                                                                                                                                                        |
| 2026-11-27 | Readings are saved on disk (400 most recent) and requests are capped at 20 a minute, two at a time.                                                                                                                                                                                                                                            | A sheet reopens instantly and for free; pasting a page of prose cannot run up a bill.                                                                                                                                                                                                                                                   |
| 2026-11-27 | Worded lines that fail to parse (`40 hours at $28 per hour`) are offered to the model too, and `10 percent of 50` now works without it.                                                                                                                                                                                                        | The first is what people type; the second should never have needed a model.                                                                                                                                                                                                                                                             |

## Needs user

- **Anthropic API key** — to smoke-test LLM assist against the real API and to measure latency
  for the three models. Everything is ready: with a key,
  `ANTHROPIC_API_KEY=… node scripts/llm-latency.mjs --app /Applications/Muny.app` prints the
  table for the README, and `node scripts/selftest.mjs --app … --plan apps/desktop/tests/selftest/llm.json`
  runs the same sheet as the evidence against the real model. Until then it ships tested against
  a stand-in server, fixtures built from the API documentation, and mocks.
- **Apple Developer ID / Windows signing certificate** — for warning-free installs. Until then the
  macOS build is ad-hoc signed and both platforms ship with documented first-launch steps.
- **A hands-on run on a real Windows PC** — Windows is otherwise verified through CI runners:
  built, driven end to end, photographed, installed with its installer and updated to 1.0.1.
- **Screen Recording permission for this session (optional)** — `screencapture` is denied here, so
  OS-level screenshots (Dock, menu bar, window chrome) cannot be taken locally. In-app snapshots
  and CI runner screenshots are used instead; see _Could not verify_.

- **The updater key is backed up** — `~/.tauri/muny-updater.key` (identical to the old
  `numy-updater.key`, which is still there), the user's NAS at
  `personal/Muny/updater-key/`, and the repository secret `TAURI_SIGNING_PRIVATE_KEY`. Delete
  the old `numy-updater.key` once satisfied; never lose all copies.

## CI history

What failed and why, so that nobody has to read old logs:

| Runs (commit)                                                      | Failure                                                                                                                                                                                                                                     | Cause and fix                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 45954834525 (`57df3fe`), 45957964214 (`a328f78`)                   | Engine test "a keystroke in a 500-line sheet": 8.3 ms on the macOS runner and 10.7 ms on Windows against a limit of 8 ms.                                                                                                                   | Every keystroke ran a backtracking `solve` pattern over each line and rebuilt the autocomplete list. Fixed in `43fda08` (plain-text pre-check, list built on demand).                                                                                                                                                             |
| 45958779041 (`43fda08`), 45962257039 (`4b089a6`)                   | Engine test "evaluates the whole 500-line sheet from cold", macOS runner only: 223 ms against a limit of 150 ms.                                                                                                                            | Formatting each number took a 40-digit logarithm. Fixed in `5f31eee` by reading the decimal's exponent instead; simple lines went from 160 µs to 16 µs.                                                                                                                                                                           |
| 45985500014 (`934cb10`)                                            | The three macOS jobs were cancelled after 15 minutes without starting: "The job was not acquired by Runner of type hosted".                                                                                                                 | GitHub was short of macOS runners; nothing in the repository. Lint, the Windows tests and the Windows debug build of the new shell code passed.                                                                                                                                                                                   |
| 45994498763 (`3f68b94`), release rehearsal 45994404342 (`9f2319c`) | macOS only: the end-to-end check "closing the window hides it" found the window visible again.                                                                                                                                              | A real bug, timing-dependent: a safety net that shows the window four seconds after launch if the interface has not reported in also re-showed a window the user had already closed to the tray. Fixed: it now fires only if the interface never reported; the check also confirms the window is still hidden five seconds later. |
| Release 46034454860 (tag `v1.0.0` on `a7dbbe0`), attempts 1 and 2  | The macOS job was cancelled twice, unstarted: "The job was not acquired by Runner of type hosted even after multiple attempts"; GitHub noted capacity limits on Apple-silicon macOS runners. The Windows job passed. Nothing was published. | Not a code problem. The macOS release job now runs on `macos-26-intel`, which builds the same universal app; the unpublished tag was moved to the commit with that change.                                                                                                                                                        |
| Release 46034454860 re-run, CI 46038915658 and 46043525701         | More macOS jobs left unstarted for lack of Apple-silicon runners.                                                                                                                                                                           | CI's macOS jobs now run on `macos-26-intel` as well (`d57766a`); since then every run has been green. Apple-silicon coverage: the end-to-end suite passed on the installed universal release on this M-series Mac.                                                                                                                |
| CI 46052070956 (`a260865`, the rename)                             | Windows only: the app could not start — WebView2 "The requested resource is in use" when creating its web view, before any app code ran.                                                                                                    | A runner fault: re-running the job passed with no change. If it recurs, the end-to-end script could retry a launch that fails during setup.                                                                                                                                                                                       |
| 45980340059 (`5f31eee`)                                            | None — all six jobs green, including the Rust tests on both platforms.                                                                                                                                                                      |                                                                                                                                                                                                                                                                                                                                   |

## Resume here

Nothing is in progress. Muny 1.1.0 is the current release, installed in `/Applications` on this
Mac. Further work is listed in `ROADMAP.md`; the items under _Needs user_ need the user.

1.1.0 (2026-11-28, commit `9836989`): the built-in AI was checked end to end on this Mac with the
debug build (`apps/desktop/tests/selftest/llm-builtin.json`): the app downloaded llama.cpp b12833,
checked and unpacked it, started it, translated lines in about 0.5 s each (1.6 s for the first,
which loads the model), and stopped it on exit. The model file was linked from an earlier
download rather than fetched again; the engine download went through the same code. LM Studio
was checked the same way (`llm-local-server.json`). CI run 46178393223 green on every job after a
fix to the Anthropic self-test plans (46176878915 failed because they no longer chose Anthropic);
release run 46179633014 published both installers; the installed 1.0.1 here updated itself to
1.1.0; update check run 46182057423 passed on macOS and Windows (1.0.1 → 1.1.0). Not checked: the
built-in AI on Windows (its download, unpacking and speed on a real PC), and the Anthropic path
against the real API (no key).

1.0.1 (2026-11-28, commit `06b5ece`): CI run 46101725705 green on every job, including the real
app on macOS and Windows; release run 46102572722 published both installers; the installed 1.0.0
on this Mac updated itself to 1.0.1 about 10 seconds after opening; update check run 46103986631
passed on macOS and Windows (1.0.0 → 1.0.1). The new behaviour was not exercised by hand in the
installed app; it was checked in the engine's golden tests and in the web preview of the UI.

To cut another release: change `version` in `app.config.json`, run `npm run sync`, add a
CHANGELOG section, push, wait for green CI, then `git tag vX.Y.Z && git push origin vX.Y.Z`.
After publishing, `gh workflow run update-check.yml -f from=<old> -f to=<new>` confirms that
installed copies update themselves on both systems.

Useful commands: `npm run check` (format, lint, types, unit tests), `npm run test:visual`
(124 checks in WebKit and Chromium), `cargo clippy --all-targets -- -D warnings && cargo test` in
`apps/desktop/src-tauri`, `npm run tauri -- build --debug --no-bundle`, then
`node scripts/e2e.mjs --app apps/desktop/src-tauri/target/debug/muny` (the real app, end to end).

## Could not verify

- **A real Windows PC.** Windows is covered by CI runners only: the app is built, driven end to
  end and photographed there, but nobody has used it by hand on Windows.
- **Apple-silicon CI.** CI and the macOS release build run on Intel runners because Apple-silicon
  runners were repeatedly unavailable; the Apple-silicon half of the universal app was checked
  on this Mac instead (the full end-to-end suite on the installed release).
- **A browser download on macOS.** The installed copy was fetched with `curl`, which sets no
  quarantine flag. A browser download is quarantined and Gatekeeper rejects the ad-hoc-signed app
  (`spctl` says "rejected"), so the first launch needs the steps in the README; those steps were
  not walked through by hand.
- **A physical press of the global shortcut on macOS.** It registers, and on Windows a real key
  press opens quick entry in CI; on macOS synthetic keys need Accessibility permission.
- **Screens on this Mac.** No Screen Recording permission here, so the pictures of the running
  app come from its own web-view snapshots and from the CI runners.
- **Keyed stock providers** (Finnhub, Twelve Data, Alpha Vantage) are tested only against the
  response shapes in their documentation.
- **LLM assist against the real API** — needs the user's key. The request follows the current
  API reference and is exercised against a stand-in, but no real model has answered it yet, so
  translation quality and latency are unmeasured.
