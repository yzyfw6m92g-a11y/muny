# Numy — build brief

> The app was renamed **Muny** on 2026-11-27 (see `STATUS.md`). This brief keeps the working name it was written with.

You are building and shipping a desktop app from an empty folder. Read this whole brief once, then work the loop in §2 until every box in §12 is checked and verified. This file is the spec: keep it in the repo as `docs/BUILD_BRIEF.md`.

## 0. Project constants

| | |
|---|---|
| App name | **Numy** (working name — keep it in one config constant so a rename is a one-line change) |
| One-liner | Type math on the left, get answers on the right. Live prices included. |
| Repo | `numy`, **public**, under the GitHub account the `gh` CLI is signed in to |
| Bundle ID | `io.github.<gh-username>.numy` |
| License | MIT |
| Platforms | macOS 11+ (universal: Apple Silicon + Intel) and Windows 10/11 x64 |
| First release | `v1.0.0` |

## 1. What we're making

A calculator that is also a notepad. Each line is a calculation; its answer appears live in a right-hand column as you type. It covers four things that no single free cross-platform app covers today:

1. **Everything a calculator does** — basic, scientific, programmer.
2. **Everything a notepad calculator does** — units, percentages, dates, time zones, variables, functions, running totals.
3. **Live market data** — currencies, crypto, stocks and indices at current prices, usable inside any expression.
4. **Understanding** — it solves equations, and when a line is plain English the parser can't read, an LLM translates it into an expression the app then computes.

This sheet is the product in miniature. Every line must work in the shipped app (it doubles as an acceptance fixture):

```
# Trip to Lisbon                                   (header — no result)
flights = $420 * 2                                 $840.00
hotel = 135 EUR * 4                                €540.00
food: 60 EUR * 5                                   €300.00     ("label:" is ignored by the math)
sum in USD                                         live — adds mixed currencies
// split three ways                                (comment)
prev / 3                                           live

20% of 150                                         30
$80 - 15%                                          $68.00
25 is what % of 200                                12.5%
5 km in miles                                      3.11 mi
72 °F in °C                                        22.22 °C
1.5 hours + 45 min                                 2 h 15 min
today + 3 weeks                                    a date
3pm in Tokyo                                       local 3 pm, shown in Tokyo time
0xFF + 0b1010                                      265
255 in hex                                         0xFF
sin(30°) + sqrt(16)                                4.5

x = 12
y = x^2 / 3                                        48
f(x) = 2x^2 + 3x - 5
f(4)                                               39
solve 2x + 3 = 11                                  x = 4
solve x^2 - 5x + 6 = 0                             x = 2, x = 3

100 USD in EUR                                     live
1 BTC in USD                                       live
AAPL                                               live price in its trading currency
10 AAPL + 5 MSFT in EUR                            live
S&P 500                                            live index level

how much are 12 shares of nvidia in pounds         read as: 12 NVDA in GBP → live
tip 18% on $64.50 split 3 ways                     read as: ($64.50 + 18%) / 3 → $25.37
monthly payment on 400k at 6.5% over 30 years      read as: pmt(400k, 6.5%, 30 years) → $2,528.27
```

## 2. How to work: loop until it ships

Work in iterations. Each one:

1. Read `STATUS.md` and `git log -15`. (First iteration: create `STATUS.md` from §11 and §12, with sections *Milestones*, *Definition of done*, *Decisions*, *Needs user*.)
2. Take the first unchecked item. If it is blocked on the user, park it under *Needs user* and take the next one.
3. Build it, then verify it the way a user would meet it: run the tests, launch the app, exercise the feature, and look at a real screenshot.
4. Commit small, push, and update `STATUS.md`. Check a box only with evidence next to it — a test name, a screenshot path, or command output.
5. Go again.

**Stop only when §12 is fully checked.** "It compiles" is not done and "tests pass" is not done; the bar is an installed, working app that a stranger can download. If your context resets or a new session picks this up, `STATUS.md` plus git history is the complete state — resume, never restart.

Decide rather than ask. Log notable decisions in `STATUS.md` with a one-line reason. The only things worth interrupting the user for are in §13.

## 3. Starting environment

- macOS 26.6 on Apple Silicon. Node 26, npm 11, git, and `gh` (signed in, `repo` + `workflow` scopes) are installed.
- **Not installed:** the Rust toolchain (install with `rustup` first — Tauri needs it) and pnpm. Only the Xcode Command Line Tools are present, not full Xcode; that is enough for desktop builds.
- The folder is empty and not yet a git repository.
- There is no Windows machine. Windows is verified through CI (§9) and cross-engine screenshot tests (§8).

## 4. Stack

- **Tauri 2** (Rust shell) + **TypeScript** + Vite, with a web UI framework of your choice and **CodeMirror 6** for the editor. Tauri because a calculator should be a ~10 MB download that opens instantly and idles at almost nothing. If Tauri blocks a must-have, record why and switch to Electron rather than dropping the feature.
- **The engine is a pure TypeScript package** with no UI or network dependencies, so it is fast, exhaustively testable, and reusable (CLI later).
- **Network and secrets live in Rust**: price fetching, the LLM call, and keychain access. API keys never reach the webview.

## 5. Product spec

### 5.1 The sheet

- Two columns: editable text on the left, right-aligned results on the right, one result per line, kept aligned when long lines wrap.
- Syntax highlighting for numbers, units, currencies, variables, functions, tickers, comments and headers.
- Results update on every keystroke. A line that is merely unfinished shows nothing — no red errors while typing. A genuinely invalid line gets a quiet marker with the reason on hover.
- Click a result to copy it. Hover shows full precision and, for live values, source and timestamp.
- A footer shows the total of the current selection or block.
- Autocomplete for variables, functions, units, currencies and tickers.

### 5.2 Calculation engine (deterministic — always runs first)

- **Arithmetic:** correct precedence, parentheses, `^`, `mod`, factorial, implicit multiplication (`2x`, `3(4+1)`), word operators (`plus`, `times`, `divided by`), scales (`5k`, `2.5M`, `3 billion`), thousands separators. **Decimal arithmetic, not binary floats** — `0.1 + 0.2` is `0.3` and money rounds correctly.
- **Scientific:** trig (degrees and radians), inverse and hyperbolic trig, logs, roots, `abs`, `round`/`floor`/`ceil`, `min`/`max`, combinatorics, constants (`pi`, `e`, `phi`).
- **Programmer:** hex, binary and octal in and out (`255 in hex`), bitwise AND/OR/XOR/NOT and shifts.
- **Percentages:** `20% of 150`, `150 + 20%`, `$80 - 15%`, `25 is what % of 200`, `120 is 20% of what`, percentage change between two values.
- **Units:** length, mass, volume, area, temperature, time, speed, data (distinguish KB and KiB), angle, energy, power, pressure, and CSS units (`px`/`pt`/`em`/`rem`, configurable base). Compound units (`km/h`). Convert with `in`, `to` or `as`.
- **Currencies:** ISO codes, symbols and names (`$`, `USD`, `dollars`), formatted per currency.
- **Dates and times:** `today`, `now`, `tomorrow`, date arithmetic, differences (`days until 25 Dec`), time zones by city or abbreviation, Unix timestamps.
- **Variables, labels, comments, headers:** `x = 5`; `Rent: 1200` (label ignored); `//` comments; `#` headers.
- **Line references and aggregates:** `prev`, `sum`/`total`, `avg`/`average`, scoped to the block above (back to the last blank line or header).
- **Functions:** user-defined with one or more arguments (`f(x, y) = ...`); built-in finance helpers (`pmt`, compound interest, future and present value).
- **Symbol precedence:** user variables win, then units and currencies, then tickers. Document this, and give an explicit escape for collisions (some tickers are also currency codes or words), e.g. `$AAPL`.
- **Performance:** re-evaluate only lines affected by an edit. A 500-line sheet stays under one frame per keystroke. Typing never waits on the network.

### 5.3 Solver

- `solve <equation>` (optionally `for <var>`): linear, quadratic, and polynomial equations; systems of linear equations across consecutive lines; numeric fallback for the rest (`solve cos(x) = x`).
- Exact answers where they exist; approximations marked with `≈`.

### 5.4 Calculator keypad

"All the features of a calculator" means nobody should miss the stock Calculator app. Add a toggleable keypad panel with **Basic**, **Scientific** and **Programmer** layouts. Keys type into the current line, so the sheet itself is the history tape.

### 5.5 Live prices

- **Covers:** fiat FX, major crypto, stocks and ETFs by ticker, and major indices by name or symbol (S&P 500, Nasdaq, Dow, FTSE 100, DAX, Nikkei, …). Company names resolve to tickers through autocomplete.
- **Works out of the box with no API key.** Build a provider interface with at least one keyless default per asset class, plus optional bring-your-own-key providers for better or faster data. Candidates to evaluate — confirm each still works and its terms allow this use before committing: Frankfurter/ECB for FX; Coinbase or CoinGecko public endpoints for crypto; Stooq or Yahoo's public chart endpoint for stocks and indices; Finnhub, Twelve Data or Alpha Vantage as keyed options.
- **Honest about freshness.** Every live result carries a subtle marker; hover shows source, timestamp, and whether the market is open, closed or delayed. Refresh on an interval while the window is focused (default 60 s, configurable), pause when hidden, and offer a manual refresh shortcut.
- **Offline-safe.** Cache the last good value on disk. With no network, show the cached value marked stale — never a blank and never a silently old number.
- Batch requests, back off on rate limits, attribute data sources in About and the README, and include a "prices may be delayed; not investment advice" note.

### 5.6 LLM assist

The LLM is a translator, never a calculator. It turns a line the parser couldn't read into Numy's own expression syntax; the engine then computes the number. This keeps answers exact and checkable.

- **Trigger:** only when the deterministic parser fails on a line that looks like language. Debounce (~700 ms idle), cancel in-flight requests on edit, and cache by line text.
- **Shows its work:** the interpreted expression appears as ghost text beside the line (`read as: 12 NVDA in GBP`) with a small AI marker. One click or keystroke replaces the line with that expression.
- **Guardrail:** the model may use only numbers present in the user's line plus the engine's own syntax, functions and data sources. It must never invent a price, rate or fact. If it can't express the line, it says so and the line shows nothing.
- **Request:** send the single line plus the names (not values) of in-scope variables and functions. Use structured output so the reply is always `{ expression, note }` or a "can't translate" result. Keep the system prompt byte-stable so prompt caching applies. Handle refusals, timeouts and rate limits quietly.
- **Provider:** Claude via the Anthropic API, called from Rust over HTTPS (there is no official Rust SDK). **Load the `claude-api` skill before writing any API code** — request shapes changed recently and code written from memory will be wrong. Default model `claude-opus-5-5` at low effort; Settings also offers `claude-sonnet-5-5` and `claude-haiku-5-5`. Measure round-trip latency for all three and note the result in the README. Put the provider behind an interface so others can be added.
- **Bring your own key**, stored in the OS keychain. With no key the feature is simply off and everything else works. Settings states plainly what is sent and when.

### 5.7 App

- **Documents:** multiple sheets in a sidebar, autosaved as plain UTF-8 text files in a user-choosable folder (so iCloud/Dropbox/OneDrive sync just works). Create, rename, duplicate, delete, pin, search across sheets.
- **Export and copy:** copy a result, copy a line with its result, copy the whole sheet; export to text, Markdown, CSV and PDF.
- **Quick entry:** a global hotkey (configurable) opens a small floating one-line calculator from anywhere; Enter copies the result and dismisses it.
- **Menu bar / system tray** icon with quick entry, open, and quit. Launch at login is optional.
- **Settings:** theme (system/light/dark), font size, decimal places and rounding, thousands and decimal separators, default currency, angle unit, refresh interval, data providers and keys, LLM on/off and model, hotkeys, documents folder.
- **Shortcuts** are the same on both platforms with ⌘ swapped for Ctrl. Include a shortcut cheat-sheet and a first-run sample sheet that teaches the syntax by example.
- **Auto-update** from GitHub Releases.
- **Privacy:** no telemetry or analytics. The only network calls are price providers, the update check, and the LLM when the user has added a key.
- **Accessibility:** fully keyboard-operable, screen-reader labels, visible focus, AA contrast, respects reduced motion.

## 6. Brand and design

- **Logo:** an equals sign and nothing else — two rounded horizontal bars on a single-colour rounded tile. No gradients, gloss or extra glyphs. Draw it as an SVG master and derive every asset from it.
- **Assets:** macOS `.icns` built on Apple's icon grid (so it sits correctly in the Dock and current macOS doesn't wrap it in a generic container), Windows `.ico` (16–256 px), a monochrome template icon for the menu bar and tray, installer/DMG artwork, favicon, and a README banner. The mark must stay crisp at 16 px — pixel-snap the small sizes.
- **Look:** calm, typographic and spacious; the numbers are the interface. One accent colour used for results and the logo, a light and a dark theme with dark as default. Choose an accent that is clearly Numy's own — not the green-on-black of existing notepad calculators and not stock-Calculator orange.
- **Type:** bundle open-licensed fonts (a UI sans and a monospace with tabular figures). Never fall back to system fonts for app text; that is the main cause of the two platforms looking different.
- Define colours, spacing, radii, type and motion as design tokens in one place. Every screen should feel finished — empty states, settings, About, onboarding, error states.
- **Originality:** this is a new product in an existing category. Do not copy the name, icon, layout, copy text or code of Numi, Soulver or any other app.

## 7. Same look on Mac and Windows

- One UI codebase and one set of tokens, with identical layout, spacing, colours, fonts and icons on both.
- Custom title bar of the same height and layout on both. macOS keeps its native traffic lights inset into it; Windows gets caption buttons drawn in the same style.
- Custom-styled scrollbars, menus, inputs and focus rings, so no platform-default widgets show through. Solid backgrounds rather than platform-specific vibrancy or Mica.
- Platform conventions that users expect stay native: ⌘ vs Ctrl, menu bar vs tray, installer format.

## 8. Quality

- **Golden corpus:** a plain-text file of `expression → expected result` with at least 300 cases across every family in §5.2–5.3, including edge cases (precision, unit chains, percent forms, date boundaries, symbol collisions). Runs in CI on macOS and Windows. Never weaken a test to make it pass.
- **Live data and LLM** are tested against recorded fixtures and mocks in CI, plus a real smoke test locally when credentials exist.
- **Visual parity:** Playwright renders the key screens (sheet, sidebar, settings, quick entry, keypad; light and dark) in both WebKit and Chromium — the engines behind macOS and Windows webviews — and fails if they differ beyond a small tolerance. Upload the screenshots as CI artifacts.
- **Real-app checks on this Mac:** build the release bundle, install it to `/Applications`, launch it, run the §1 sheet, and look at the screenshots yourself.
- Lint, type-check, and format in CI.

## 9. Repository and releases

- Create the public repo at the start: Actions minutes are free for public repos, and macOS runners are costly on private ones. Before every push, confirm no secrets or keys are in the tree.
- **Repo contents:** a README with banner, screenshots, feature list with examples, download links for both platforms, first-launch instructions, build-from-source steps, privacy and data-source notes; `LICENSE`; `CHANGELOG.md`; `CONTRIBUTING.md`; issue templates.
- **CI:** on every push — lint, type-check, engine tests, visual tests, and a debug build on macOS and Windows runners.
- **Release:** pushing a `v*` tag builds a macOS universal `.dmg` and a Windows installer, attaches them with checksums and updater metadata to a GitHub Release with readable notes.
- **Updater keys:** generate the Tauri updater key pair, store the private key as a repo secret with `gh secret set`, and also save it outside the repo at `~/.tauri/numy-updater.key`. Tell the user to back it up — without it, future updates can't be signed.
- **Code signing:** if Apple Developer ID or Windows certificate secrets exist, sign and notarize. If not, ad-hoc sign the macOS build, ship anyway, and put the exact first-launch steps for both platforms (Gatekeeper, SmartScreen) at the top of the README and release notes.
- **Prove the download works:** fetch the published macOS artifact from the release page as a user would, install it, and launch it. Then publish `v1.0.1` and confirm the installed `v1.0.0` updates itself.

## 10. Guardrails

- Keys live in the OS keychain or repo secrets — never in git, logs, or the webview.
- Respect each data provider's terms and rate limits.
- Don't mark anything verified without evidence, and say plainly in `STATUS.md` what you could not verify.
- Features in this brief are the scope. Ideas beyond it go in §15 or a `ROADMAP.md`, not into v1.

## 11. Milestones (in order)

1. **Setup** — toolchain, scaffold, git, public repo, CI skeleton, `STATUS.md`.
2. **Engine core** — arithmetic, precision, variables, golden-corpus harness.
3. **Sheet UI and design system** — editor, result column, tokens, themes, fonts, title bar.
4. **Engine breadth** — percentages, units, currencies, dates and time zones, bases, aggregates, functions, finance helpers.
5. **Solver.**
6. **Live prices** — providers, cache, staleness UI, settings.
7. **LLM assist.**
8. **App shell** — documents, search, export, keypad, quick entry, tray, shortcuts, settings, onboarding sheet.
9. **Brand** — logo, icon set, installer art, README visuals.
10. **Ship** — release workflow, updater, signing path, `v1.0.0`.
11. **Polish and full verification** — walk §12 end to end, fix what you find, cut `v1.0.1`.

## 12. Definition of done

- [ ] Every line of the §1 sheet gives the right result in the installed app.
- [ ] Golden corpus (300+ cases) passes in CI on macOS and Windows.
- [ ] FX, crypto, a stock and an index each resolve with no API key; going offline shows cached values marked stale; hover shows source and time.
- [ ] With an API key, plain-English lines resolve through a visible interpreted expression; with no key the app works fully and the feature is cleanly off.
- [ ] Solver handles linear, quadratic, polynomial, linear systems, and a numeric case.
- [ ] Keypad works in Basic, Scientific and Programmer layouts.
- [ ] Multiple sheets, autosave, search, export, quick entry, tray, settings and shortcuts all work.
- [ ] The `=` icon appears correctly in the Dock, the Windows taskbar and installer assets, the tray, and the README, and is legible at 16 px.
- [ ] Cross-engine visual tests pass for all key screens in light and dark.
- [ ] The release build is installed in `/Applications` on this Mac, launches from Spotlight, and its screenshots have been reviewed.
- [ ] The public repo has a complete README, license and green CI.
- [ ] Release `v1.0.0` is published with a macOS universal `.dmg`, a Windows installer and checksums; the downloaded macOS artifact installs and launches.
- [ ] Auto-update from `v1.0.0` to `v1.0.1` is confirmed on macOS.
- [ ] `STATUS.md` is current, with anything unverified and everything under *Needs user* stated plainly.

## 13. Things only the user can provide

Don't block on these; build around them and list them under *Needs user*.

- An Anthropic API key, to smoke-test LLM assist for real (otherwise it ships tested against mocks).
- Apple Developer ID and a Windows signing certificate, for warning-free installs (otherwise it ships with documented first-launch steps).
- A hands-on run on a real Windows PC.
- A final decision on the name. "Numy" is one letter from the existing app "Numi"; a more distinct name is safer for a public release.

## 14. Final report

When §12 is complete, report in under a page: what shipped, the repo and release links, the latency numbers for the three LLM models, what remains unverified, and what the user needs to do next (§13 plus backing up the updater key).

## 15. After v1 (only once §12 is fully checked)

Inline graphs (`plot f(x)`), historical prices (`AAPL on 2024-01-02`), commodities, a `numy "5 km in miles"` CLI built on the engine package, Homebrew cask and winget manifests, a Linux build, a landing page with an OS-aware download button, share-sheet-as-image, and a plugin API for custom units and functions.
