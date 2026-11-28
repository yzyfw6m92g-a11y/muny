# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [1.1.0] - 2026-11-28

- **AI that runs on your computer, free.** Settings → AI assist can download a built-in model
  (Qwen3 1.7B, about 1.1 GB) and the llama.cpp engine to run it, both checked against
  fingerprints built into the app. Lines never leave the computer, and the engine stops after 10
  minutes without use. LM Studio and Ollama work too. Anthropic's API stays as an option.
- The AI instructions say more about percentages, coins and unit questions, which helps small
  models.

## [1.0.1] - 2026-11-27

- **Names of several words.** `kitchen cabinets = $4,500` defines a name; later lines can use
  `kitchen cabinets` in any case, and autocomplete offers it.
- **Company names mean their stock**: `apple`, `nvidia * 10`, `home depot in EUR`. A name you
  define wins, so `apple = 3` is still your number.

## [1.0.0] - 2026-11-27

The first release.

- **The sheet.** Type on the left, answers on the right, on every keystroke. Click an answer to
  copy it; hover for full precision.
- **Arithmetic in exact decimals** — `0.1 + 0.2` is `0.3` — with percentages, implied
  multiplication, scales (`5k`, `2.5M`), factorials, bitwise operators, and hex, binary and octal.
- **Units, currencies, dates and time zones**: `5 km in miles`, `72 °F in °C`,
  `1.5 hours + 45 min`, `today + 3 weeks`, `3pm in Tokyo`.
- **Variables, functions, labels and totals**: `rent = $1450`, `f(x) = 2x^2 + 3x - 5`, `sum`,
  `prev`.
- **A solver**: `solve 2x + 3 = 11`, quadratics and higher polynomials, systems of linear
  equations across lines, and a numeric fallback (`solve cos(x) = x`).
- **Live prices** for currencies, crypto, shares and indices with no setup. Every live value
  shows its source and time, and the last value is kept for when you are offline. Share and index
  prices come from Yahoo Finance's unofficial public feed unless you add a provider key.
- **AI assist** (optional, with your own Anthropic API key): a line in plain English is
  translated into an expression you can see, and the app does the arithmetic.
- **A keypad** with Basic, Scientific and Programmer layouts.
- **Sheets** saved as plain text files, with search, pinning, and export to text, Markdown, CSV
  and PDF.
- **Quick entry** from anywhere with a global shortcut, a menu-bar / tray icon, and updates that
  install themselves.
- Light and dark themes, identical on macOS and Windows.
- Unix timestamps read as dates: `unix 1700000000`, `1700000000 as date`.
- Word forms the calculator reads itself: `12 times 4`, `100 divided by 8`, `10 percent of 50`,
  `2 to the power of 10`, and fractions such as `half of 250` or `two thirds of 300`.
