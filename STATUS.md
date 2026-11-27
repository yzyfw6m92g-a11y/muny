# Numy — build status

This file plus `git log` is the complete state of the build. The spec is
[`docs/BUILD_BRIEF.md`](docs/BUILD_BRIEF.md). To resume: read this file and `git log -15`, take the
first unchecked milestone item, build it, verify it the way a user would, commit, push, update
this file. A box is checked only with evidence beside it.

Last updated: 2026-11-27 (milestones 1–5 done; milestone 6 — live prices — in progress, see _Resume here_)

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
- [ ] **6. Live prices** — providers, cache, staleness UI, settings. _In progress._
      Done and verified: Rust price module (`src-tauri/src/quotes.rs`) with on-disk cache, stale
      fallback, back-off and 17 passing Rust tests against recorded provider responses; keychain
      module; real debug build resolved `sum in USD` → `$1,761.90`, `100 USD in EUR` → `€91.12`
      (ECB via Frankfurter) and `1 BTC in USD` (Coinbase) with no key (`scripts/selftest.mjs`).
      Written but not yet verified: the "choose a stock source" banner, ticker autocomplete
      (11,708 symbols in `apps/desktop/public/data/tickers.json`), fast-fail for unresponsive
      stock sources, and the self-test "keep page awake" fix. Not started: Settings → Live data
      pane (keys, provider, refresh interval), CI step for `cargo test`, offline/stale evidence.
- [ ] **7. LLM assist.**
- [ ] **8. App shell** — documents, search, export, keypad, quick entry, tray, shortcuts, settings,
      onboarding sheet.
- [ ] **9. Brand** — logo, icon set, installer art, README visuals.
- [ ] **10. Ship** — release workflow, updater, signing path, `v1.0.0`.
- [ ] **11. Polish and full verification** — walk the definition of done end to end, fix what
      turns up, cut `v1.0.1`.

## Definition of done

- [ ] Every line of the §1 sheet gives the right result in the installed app.
- [ ] Golden corpus (300+ cases) passes in CI on macOS and Windows.
- [ ] FX, crypto, a stock and an index each resolve with no API key; going offline shows cached
      values marked stale; hover shows source and time.
- [ ] With an API key, plain-English lines resolve through a visible interpreted expression; with
      no key the app works fully and the feature is cleanly off.
- [ ] Solver handles linear, quadratic, polynomial, linear systems, and a numeric case.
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

| Date       | Decision                                                                                                                                          | Reason                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 2026-11-27 | Stack as recommended: Tauri 2 + TypeScript + Vite + CodeMirror 6; UI in Preact with signals.                                                      | Small download, instant start; Preact keeps the webview bundle light and the code familiar.                     |
| 2026-11-27 | npm workspaces (`packages/engine`, `apps/desktop`), no pnpm.                                                                                      | npm 11 is already installed; one fewer tool for contributors.                                                   |
| 2026-11-27 | TypeScript pinned to 6.0.x, not 7.                                                                                                                | `typescript-eslint` 8 does not yet support the TS 7 native compiler.                                            |
| 2026-11-27 | App name, identifier and version live in `app.config.json`; `scripts/sync-app-config.mjs` rewrites every derived file and CI fails if they drift. | Makes a rename a one-line change, as the brief asks.                                                            |
| 2026-11-27 | Commits use the GitHub no-reply address and the licence names "The Numy contributors".                                                            | The repo is public; keeps the owner's personal name and email out of it.                                        |
| 2026-11-27 | Accent colour is "Iris" violet `#6D56EF` (lighter tint on dark, darker shade on light).                                                           | Clearly distinct from notepad-calculator green and Calculator orange; passes AA in both themes.                 |
| 2026-11-27 | Icons are redrawn per size with pixel-snapped geometry (`scripts/gen-brand.mjs`) instead of downscaling one bitmap.                               | Keeps the two bars crisp at 16 px.                                                                              |
| 2026-11-27 | Default sheets folder will be `~/Numy` (user-choosable).                                                                                          | `~/Documents` triggers a macOS permission prompt that an ad-hoc-signed app would re-trigger after every update. |

## Needs user

- **Anthropic API key** — to smoke-test LLM assist for real and to measure latency for the three
  models. Until then LLM assist ships tested against recorded fixtures and mocks.
- **Apple Developer ID / Windows signing certificate** — for warning-free installs. Until then the
  macOS build is ad-hoc signed and both platforms ship with documented first-launch steps.
- **A hands-on run on a real Windows PC** — Windows is otherwise verified only through CI.
- **Final decision on the name** — "Numy" is one letter from the existing app "Numi".
- **Screen Recording permission for this session (optional)** — `screencapture` is denied here, so
  OS-level screenshots (Dock, menu bar, window chrome) cannot be taken locally. In-app snapshots
  and CI runner screenshots are used instead; see _Could not verify_.

- **Stock and index prices without a key** — the brief asks for these out of the box, but no
  keyless source both works and permits it (see Decisions). As built, each user must add a free
  key or opt in to Yahoo's unofficial feed. Decide whether that is acceptable, or whether the
  opt-in should be on by default despite Yahoo's terms.

## Resume here

Uncommitted work: none (everything is pushed). Next steps, in order:

1. Rebuild the debug app and run `node scripts/selftest.mjs --app apps/desktop/src-tauri/target/debug/numy --settings '{"allowUnofficialStocks":true}'`.
   On 2026-11-27 this stalled because the Mac's screen was locked: WebKit suspends pages in
   windows that cannot be seen. `selftest::keep_page_awake` was added to counter that and has
   not been run yet. If it still stalls, run self-tests only while the screen is unlocked.
2. Finish milestone 6: Settings → Live data pane, `cargo test` in CI, offline run showing stale
   values (add a self-test step that forces a refresh; cached rates younger than their
   freshness window are correctly served as current).
3. Then milestones 7–11 as listed above (LLM assist needs the `claude-api` skill loaded first).

## Could not verify

- **Yahoo opt-in, end to end in the app.** The endpoint returned AAPL, ^GSPC and SHEL.L correctly
  at 02:35 (saved as `src-tauri/tests/fixtures/yahoo-*.json` and covered by tests), then started
  dropping this machine's connections during the TLS handshake after about fifteen requests.
- **CI on the latest commits.** Runs for `57df3fe` and `a328f78` failed only on the keystroke-speed
  test (8–11 ms against an 8 ms limit on CI machines); the cause was fixed in `43fda08`
  (now 0.15 ms). The result of that run and of this commit has not been checked yet.
- **Keyed stock providers** are tested only against the response shapes in their documentation.
