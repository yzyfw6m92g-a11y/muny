# Third-party notices

Muny is released under the MIT licence (see `LICENSE`). It is built with, and distributes, the
work of others. This file names them and the terms they are used under.

## Typefaces (distributed with the app)

| Typeface                                             | Copyright                          | Licence                                                                             |
| ---------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------- |
| [Inter](https://rsms.me/inter/)                      | The Inter Project Authors          | SIL Open Font License 1.1 — `apps/desktop/src/assets/pdf/Inter-LICENSE.txt`         |
| [JetBrains Mono](https://www.jetbrains.com/lp/mono/) | The JetBrains Mono Project Authors | SIL Open Font License 1.1 — `apps/desktop/src/assets/pdf/JetBrainsMono-LICENSE.txt` |

## Libraries (compiled into the app)

| Library                                                                                                                      | Licence           |
| ---------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| [Tauri](https://tauri.app) and its plugins (dialog, clipboard, opener, global shortcut, autostart, single instance, updater) | MIT or Apache-2.0 |
| [CodeMirror 6](https://codemirror.net)                                                                                       | MIT               |
| [Preact](https://preactjs.com) and [@preact/signals](https://github.com/preactjs/signals)                                    | MIT               |
| [decimal.js](https://github.com/MikeMcl/decimal.js)                                                                          | MIT               |
| [pdf-lib](https://pdf-lib.js.org) and [@pdf-lib/fontkit](https://github.com/Hopding/fontkit)                                 | MIT               |
| [reqwest](https://github.com/seanmonstar/reqwest), [tokio](https://tokio.rs), [serde](https://serde.rs)                      | MIT or Apache-2.0 |
| [keyring](https://github.com/open-source-cooperative/keyring-rs)                                                             | MIT or Apache-2.0 |
| [trash](https://github.com/Byron/trash-rs)                                                                                   | MIT               |

The complete list, with versions, is in `package-lock.json` and
`apps/desktop/src-tauri/Cargo.lock`.

## Downloaded on request (built-in AI)

Not shipped with the app. They are downloaded only when you click Download in Settings → AI
assist, from the addresses below, and checked against SHA-256 fingerprints in
`apps/desktop/src-tauri/src/local_ai.rs`.

| Component                                                                                                                     | Copyright                 | Licence                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------- | --------------------------------------------------------------------------------- |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) release b12833 (`llama-server`, libraries)                                 | The ggml authors          | MIT; the Windows build also includes LLVM OpenMP (Apache-2.0 with LLVM exception) |
| [Qwen3 1.7B](https://huggingface.co/Qwen/Qwen3-1.7B), 4-bit GGUF by [Unsloth](https://huggingface.co/unsloth/Qwen3-1.7B-GGUF) | Alibaba Cloud (Qwen team) | Apache-2.0                                                                        |

## Data

| Data                                    | Source                                                                                                                                                                                                                            | Terms                                                                                                                                                                                |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Exchange rates                          | European Central Bank reference rates, through [Frankfurter](https://frankfurter.dev)                                                                                                                                             | ECB reference rates are published for information; Frankfurter is an open-source, free service                                                                                       |
| Exchange rates not published by the ECB | [Coinbase](https://www.coinbase.com) public exchange-rate endpoint; [currency-api](https://github.com/fawazahmed0/exchange-api)                                                                                                   | Public endpoint; CC0                                                                                                                                                                 |
| Crypto prices                           | Coinbase public exchange-rate endpoint                                                                                                                                                                                            | Public endpoint                                                                                                                                                                      |
| Share and index prices                  | Yahoo Finance's public feed by default; or the provider whose key you add — [Finnhub](https://finnhub.io), [Twelve Data](https://twelvedata.com) or [Alpha Vantage](https://www.alphavantage.co) — under your agreement with them | Yahoo's feed is unofficial: undocumented, not permitted for automated access without permission under Yahoo's terms, and liable to stop working. It can be switched off in Settings. |
| Company names for autocomplete          | [Nasdaq Trader symbol directory](https://www.nasdaqtrader.com/trader.aspx?id=symboldirdefs)                                                                                                                                       | Published for public use                                                                                                                                                             |
| Plain-English translation               | The built-in model or a local server on your computer; or the [Anthropic API](https://platform.claude.com), with your own key                                                                                                     | Licences above for the built-in model; your agreement with Anthropic for its API                                                                                                     |

Prices may be delayed and may be wrong. Nothing in Muny is investment advice.
