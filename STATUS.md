# Numy — build status

This file plus `git log` is the complete state of the build. The spec is
[`docs/BUILD_BRIEF.md`](docs/BUILD_BRIEF.md). To resume: read this file and `git log -15`, take the
first unchecked milestone item, build it, verify it the way a user would, commit, push, update
this file. A box is checked only with evidence beside it.

Last updated: 2026-11-27 (milestones 1–7 done; the app shell of milestone 8 is partly built and is next — see _Resume here_)

## Milestones

- [x] **1. Setup** — toolchain, scaffold, git, public repo, CI skeleton, `STATUS.md`.
      _Evidence: Rust 1.100 via rustup; https://github.com/yzyfw6m92g-a11y/numy is public; first CI run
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
      _(a) no key, fresh profile — `sum in USD` → `$1,761.90` and `100 USD in EUR` → `€91.12` (ECB
      via Frankfurter), `1 BTC in USD` → `$61,538.88` (Coinbase); `AAPL` and `S&P 500` ask for a
      source (`docs/evidence/m6-live-prices-keyless.txt`)._
      _(b) after the one-click opt-in to Yahoo's feed, still no key — `AAPL` → `$355.58`,
      `10 AAPL + 5 MSFT in EUR` → `€5,471.93`, `S&P 500` → `7,182.78`._
      _(c) same profile with the network unreachable and a forced refresh — every live value is
      the cached one marked stale, including `prev / 3`, which depends on one
      (`docs/evidence/m6-live-prices-optin-offline.txt`)._
      _(d) hover card on `10 AAPL + 5 MSFT in EUR` reads "Apple Inc. — Yahoo Finance · 16:00
      (25 Nov 2026) · market closed … USD/EUR — ECB via Frankfurter · 10:00 (20 h ago) · daily
      reference rate" (`docs/evidence/m6-hover-card.json`, `…-hover-card-debug-build-macos.png`)._
      _(e) Settings → Live data pane (`docs/evidence/m6-settings-live-data-debug-build-macos.png`):
      refresh interval, provider, three key fields that save to the keychain, the Yahoo switch._
      _(f) 17 Rust tests against recorded provider responses run in CI on macOS and Windows (run
      45980340059). Quotes saved by an earlier run are shown at once and refreshed on first use._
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
- [ ] **8. App shell** — documents, search, export, keypad, quick entry, tray, shortcuts, settings,
      onboarding sheet. _Partly done._
      Verified in the real debug build (`apps/desktop/tests/selftest/shell.json` →
      `docs/evidence/m8-shell-debug-build-macos.json`): tray icon exists; macOS menu bar has
      Numy/File/Edit/View/Window/Help; a global shortcut registers; quick entry opens, takes
      `2 hours 30 min in minutes`, shows `150 min`, Enter puts `150 min` on the clipboard and hides
      the window (`docs/evidence/m8-quick-entry-debug-build-macos.png`); closing the main window
      hides it and it comes back; Settings, Shortcuts, About and the keypad render
      (`docs/evidence/m8-keypad-debug-build-macos.png`).
      Still to do: PDF export (`src/lib/pdf.ts` is a stub that throws), keypad keys exercised in
      all three layouts, sheets/search/export walked through in the real app, launch at login
      (to be exercised on CI runners, not on this Mac), onboarding sheet review.
- [ ] **9. Brand** — logo, icon set, installer art, README visuals.
- [ ] **10. Ship** — release workflow, updater, signing path, `v1.0.0`.
- [ ] **11. Polish and full verification** — walk the definition of done end to end, fix what
      turns up, cut `v1.0.1`.

## Definition of done

- [ ] Every line of the §1 sheet gives the right result in the installed app.
- [x] Golden corpus (300+ cases) passes in CI on macOS and Windows.
      _Evidence: run 45980340059 — "Tests (macos-latest)" and "Tests (windows-latest)" green;
      `packages/engine/test/golden.txt` now holds about 810 cases (757 engine tests in all)._
- [x] FX, crypto, a stock and an index each resolve with no API key; going offline shows cached
      values marked stale; hover shows source and time.
      _Evidence: milestone 6 (a)–(d). FX and crypto need nothing at all. A stock and an index need
      no key but do need the one-click opt-in to Yahoo's unofficial feed — see Needs user._
- [x] With an API key, plain-English lines resolve through a visible interpreted expression; with
      no key the app works fully and the feature is cleanly off.
      _Evidence: milestone 7. "With an API key" is shown against a stand-in for the API, as §13
      allows; the smoke test against the real API is waiting for the user's key._
- [x] Solver handles linear, quadratic, polynomial, linear systems, and a numeric case.
      _Evidence: corpus section "solver" (51 cases) green in CI on both platforms; in the real app
      `solve 2x + 3 = 11` → `x = 4` and `solve x^2 - 5x + 6 = 0` → `x = 2, x = 3`._
- [ ] Keypad works in Basic, Scientific and Programmer layouts.
- [ ] Multiple sheets, autosave, search, export, quick entry, tray, settings and shortcuts all work.
- [ ] The `=` icon appears correctly in the Dock, the Windows taskbar and installer assets, the
      tray, and the README, and is legible at 16 px.
- [ ] Cross-engine visual tests pass for all key screens in light and dark.
- [ ] The release build is installed in `/Applications` on this Mac, launches from Spotlight, and
      its screenshots have been reviewed.
- [ ] The public repo has a complete README, license and green CI.
- [ ] Release `v1.0.0` is published with a macOS universal `.dmg`, a Windows installer and
      checksums; the downloaded macOS artifact installs and launches.
- [ ] Auto-update from `v1.0.0` to `v1.0.1` is confirmed on macOS.
- [ ] `STATUS.md` is current, with anything unverified and everything under _Needs user_ stated
      plainly.

## Decisions

| Date       | Decision                                                                                                                                                                                                                                                            | Reason                                                                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-27 | Stack as recommended: Tauri 2 + TypeScript + Vite + CodeMirror 6; UI in Preact with signals.                                                                                                                                                                        | Small download, instant start; Preact keeps the webview bundle light and the code familiar.                                                                                              |
| 2026-11-27 | npm workspaces (`packages/engine`, `apps/desktop`), no pnpm.                                                                                                                                                                                                        | npm 11 is already installed; one fewer tool for contributors.                                                                                                                            |
| 2026-11-27 | TypeScript pinned to 6.0.x, not 7.                                                                                                                                                                                                                                  | `typescript-eslint` 8 does not yet support the TS 7 native compiler.                                                                                                                     |
| 2026-11-27 | App name, identifier and version live in `app.config.json`; `scripts/sync-app-config.mjs` rewrites every derived file and CI fails if they drift.                                                                                                                   | Makes a rename a one-line change, as the brief asks.                                                                                                                                     |
| 2026-11-27 | Commits use the GitHub no-reply address and the licence names "The Numy contributors".                                                                                                                                                                              | The repo is public; keeps the owner's personal name and email out of it.                                                                                                                 |
| 2026-11-27 | Accent colour is "Iris" violet `#6D56EF` (lighter tint on dark, darker shade on light).                                                                                                                                                                             | Clearly distinct from notepad-calculator green and Calculator orange; passes AA in both themes.                                                                                          |
| 2026-11-27 | Icons are redrawn per size with pixel-snapped geometry (`scripts/gen-brand.mjs`) instead of downscaling one bitmap.                                                                                                                                                 | Keeps the two bars crisp at 16 px.                                                                                                                                                       |
| 2026-11-27 | Default sheets folder will be `~/Numy` (user-choosable).                                                                                                                                                                                                            | `~/Documents` triggers a macOS permission prompt that an ad-hoc-signed app would re-trigger after every update.                                                                          |
| 2026-11-27 | Prices: FX from the ECB via Frankfurter, then Coinbase, then currency-api; crypto from Coinbase. Stocks and indices from the user's own key (Finnhub, Twelve Data, Alpha Vantage) or, per user, an opt-in to Yahoo Finance's public chart endpoint. Off by default. | No keyless stock source both works and allows it: Stooq now serves a JavaScript wall, and Yahoo's terms forbid automated access. The user decides, with the trade-off stated in the app. |
| 2026-11-27 | The opt-in to Yahoo stays off by default (instruction relayed from the user's main session).                                                                                                                                                                        | Not to be switched on without the user saying so.                                                                                                                                        |
| 2026-11-27 | Evidence comes from a self-test mode (`APP_SELFTEST_DIR`) that drives the real build and snapshots its web view, not from OS screenshots.                                                                                                                           | This session has no Screen Recording permission; the mode also runs on CI and never touches the user's data.                                                                             |
| 2026-11-27 | A calculation carries on after a conversion: `120 EUR in USD + 15%`, `5 km in m - 2 km`.                                                                                                                                                                            | It was an error before, and it is the first thing typed into quick entry.                                                                                                                |
| 2026-11-27 | Hover shows 10 significant digits for values worked out from live prices (20 for exact arithmetic).                                                                                                                                                                 | A quote is good to a handful of digits; the rest of the quotient is noise.                                                                                                               |
| 2026-11-27 | The editor and the settings pane always reserve their scrollbar's width.                                                                                                                                                                                            | WebKit and Chromium disagree about when a styled scrollbar takes space; reserving it keeps the two identical.                                                                            |
| 2026-11-27 | Quick entry: `Alt+Shift+N` by default (changeable), a 640×88 window in the upper middle of the screen the pointer is on.                                                                                                                                            | Does not collide with common system or app shortcuts on either platform.                                                                                                                 |
| 2026-11-27 | A translated line is calculated by the engine in the line's place (`EvalEnv.translate`), and the reading is checked first: every number in it must appear in the user's line, as figures or as words.                                                               | Makes "the model never calculates and never invents a number" something the code enforces, not something the prompt hopes for.                                                           |
| 2026-11-27 | Requests to Claude Opus 5.5 and Sonnet 5.5 opt in to Anthropic's server-side refusal fallback (`fallbacks: "default"`); if the account lacks that beta the app drops it and carries on.                                                                             | Anthropic's guidance for these models: a declined request is retried on another Claude model instead of failing. Haiku 5.5 has no such fallback.                                         |
| 2026-11-27 | Readings are saved on disk (400 most recent) and requests are capped at 20 a minute, two at a time.                                                                                                                                                                 | A sheet reopens instantly and for free; pasting a page of prose cannot run up a bill.                                                                                                    |
| 2026-11-27 | Worded lines that fail to parse (`40 hours at $28 per hour`) are offered to the model too, and `10 percent of 50` now works without it.                                                                                                                             | The first is what people type; the second should never have needed a model.                                                                                                              |

## Needs user

- **Anthropic API key** — to smoke-test LLM assist against the real API and to measure latency
  for the three models. Everything is ready: with a key,
  `ANTHROPIC_API_KEY=… node scripts/llm-latency.mjs --app /Applications/Numy.app` prints the
  table for the README, and `node scripts/selftest.mjs --app … --plan apps/desktop/tests/selftest/llm.json`
  runs the same sheet as the evidence against the real model. Until then it ships tested against
  a stand-in server, fixtures built from the API documentation, and mocks.
- **Apple Developer ID / Windows signing certificate** — for warning-free installs. Until then the
  macOS build is ad-hoc signed and both platforms ship with documented first-launch steps.
- **A hands-on run on a real Windows PC** — Windows is otherwise verified only through CI.
- **Final decision on the name** — "Numy" is one letter from the existing app "Numi".
- **Screen Recording permission for this session (optional)** — `screencapture` is denied here, so
  OS-level screenshots (Dock, menu bar, window chrome) cannot be taken locally. In-app snapshots
  and CI runner screenshots are used instead; see _Could not verify_.

- **Stock and index prices without a key** — the brief asks for these out of the box, but no
  keyless source both works and permits it (see Decisions). As built, each user adds a free key or
  flips one switch to use Yahoo's unofficial feed; the app asks the first time a ticker is typed.
  The main session has put this question to the user; until they answer, the switch stays off by
  default.
- **Back up the updater key** — `~/.tauri/numy-updater.key` signs every update. It exists only on
  this Mac and as the repository secret `TAURI_SIGNING_PRIVATE_KEY`. If it is lost, installed
  copies can never be updated again; copy it somewhere safe.

## CI history

What failed and why, so that nobody has to read old logs:

| Runs (commit)                                    | Failure                                                                                                                     | Cause and fix                                                                                                                                                         |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 45954834525 (`57df3fe`), 45957964214 (`a328f78`) | Engine test "a keystroke in a 500-line sheet": 8.3 ms on the macOS runner and 10.7 ms on Windows against a limit of 8 ms.   | Every keystroke ran a backtracking `solve` pattern over each line and rebuilt the autocomplete list. Fixed in `43fda08` (plain-text pre-check, list built on demand). |
| 45958779041 (`43fda08`), 45962257039 (`4b089a6`) | Engine test "evaluates the whole 500-line sheet from cold", macOS runner only: 223 ms against a limit of 150 ms.            | Formatting each number took a 40-digit logarithm. Fixed in `5f31eee` by reading the decimal's exponent instead; simple lines went from 160 µs to 16 µs.               |
| 45985500014 (`934cb10`)                          | The three macOS jobs were cancelled after 15 minutes without starting: "The job was not acquired by Runner of type hosted". | GitHub was short of macOS runners; nothing in the repository. Lint, the Windows tests and the Windows debug build of the new shell code passed.                       |
| 45980340059 (`5f31eee`)                          | None — all six jobs green, including the Rust tests on both platforms.                                                      |                                                                                                                                                                       |

## Resume here

Next steps, in order:

1. Milestone 8, the rest of the app shell: PDF export (`src/lib/pdf.ts` is a stub), keypad keys
   exercised in all three layouts, sheets/search/export walked through (extend
   `tests/visual/behaviour.spec.ts` and the self-test plans), launch at login on CI runners.
2. Milestones 9–11: installer art and README banner; release workflow, README and docs,
   `v1.0.0`; install the downloaded build in `/Applications`, then `v1.0.1` and the update check.

Useful commands: `npm run check` (format, lint, types, unit tests), `npm run test:visual`
(86 checks in WebKit and Chromium), `cargo clippy --all-targets -- -D warnings && cargo test` in
`apps/desktop/src-tauri`, `npm run tauri -- build --debug --no-bundle`, then
`node scripts/selftest.mjs --app apps/desktop/src-tauri/target/debug/numy [--plan apps/desktop/tests/selftest/shell.json]`.

## Could not verify

- **Windows, beyond CI.** The new shell code (tray, quick entry, global shortcut, updater, single
  instance) is checked on the Windows runner only; nothing has been looked at on a real Windows
  screen.
- **A physical press of the global shortcut.** Registration succeeds and the same handler is
  exercised directly, but synthetic key presses need Accessibility permission, which this session
  does not have.
- **How the tray icon, Dock icon and window chrome look.** No Screen Recording permission here;
  the icon files themselves were reviewed at every size.
- **Launch at login.** Not switched on on this Mac on purpose; to be exercised on CI runners.
- **Keyed stock providers** are tested only against the response shapes in their documentation.
- **LLM assist against the real API** — needs the user's key. The request follows the current
  API reference and is exercised against a stand-in, but no real model has answered it yet, so
  translation quality and latency are unmeasured.
