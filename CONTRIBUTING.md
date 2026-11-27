# Contributing

Thank you for wanting to help. This file says how the project is laid out, how to run it, and
what a change needs before it can be merged.

## Layout

| Path                     | What it is                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `packages/engine`        | The calculation engine: pure TypeScript, no UI, no network. Lexer, parser, units, dates, solver.               |
| `apps/desktop/src`       | The interface: Preact, CodeMirror 6, design tokens in `styles/tokens.css`.                                     |
| `apps/desktop/src-tauri` | The desktop shell in Rust (Tauri 2): windows, tray, sheets on disk, price providers, keychain, the AI request. |
| `scripts`                | Icon and installer artwork, the self-test runner, the end-to-end check, release helpers.                       |
| `app.config.json`        | The app's name, identifier and version. Everything else is derived from it by `npm run sync`.                  |

## Running it

You need Node 22 or later and a stable Rust toolchain ([rustup.rs](https://rustup.rs)). On
Windows you also need the WebView2 runtime (part of Windows 11) and the MSVC build tools.

```bash
npm install
npm run dev          # the desktop app, with live reload
npm run dev:web      # the interface alone in a browser, with a stand-in for the shell
```

## Checks

```bash
npm run check                 # formatting, lint, types, unit tests
npm run test:visual           # every key screen in WebKit and Chromium, compared
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
npm run tauri -- build --debug --no-bundle
node scripts/e2e.mjs --app apps/desktop/src-tauri/target/debug/numy   # the real app, end to end
```

CI runs all of these on macOS and Windows.

## Rules of the house

- **The engine is deterministic and comes first.** Anything it can calculate must never depend on
  the network or on a model.
- **The golden corpus is the contract.** `packages/engine/test/golden.txt` holds one
  `expression → result` per line. A change in behaviour adds or changes cases there; a failing
  case is never loosened to make it pass. Work out the expected value by hand or with an
  independent calculator.
- **Mac and Windows look the same.** New interface goes through the design tokens and gets a
  screen in `apps/desktop/tests/visual/screens.ts`, so that the two engines are compared.
- **No telemetry.** The only network calls are price providers, the update check, and the AI
  request when the user has added a key.
- **Keys stay in the keychain.** They are read in Rust and never reach the web view, a file or a
  log.
- **Respect data providers' terms and rate limits.** A new provider needs its terms checked and a
  recorded response in `src-tauri/tests/fixtures`.

## Pull requests

Keep them small and say what the user will notice. Include tests. If the change is visible,
attach the screenshots that `npm run test:visual` writes to `apps/desktop/tests/visual/__out__`.
