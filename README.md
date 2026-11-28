<p align="center">
  <img src="brand/banner.png" alt="Muny — type math on the left, get answers on the right." width="860">
</p>

Muny is a calculator you write in. Each line is a calculation; its answer appears beside it as
you type. It understands units, percentages, dates and currencies, keeps variables and totals,
solves equations, and looks up live prices for currencies, crypto, shares and indices. It is
free, open source, and looks the same on macOS and Windows.

## Download

| Your computer                                   | Download                                                                                                                  |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Mac (Apple silicon or Intel, macOS 11 or later) | [Muny_macOS_universal.dmg](https://github.com/yzyfw6m92g-a11y/muny/releases/latest/download/Muny_macOS_universal.dmg)     |
| Windows 10 or 11 (64-bit)                       | [Muny_Windows_x64-setup.exe](https://github.com/yzyfw6m92g-a11y/muny/releases/latest/download/Muny_Windows_x64-setup.exe) |

Every release, with checksums, is on the [releases page](https://github.com/yzyfw6m92g-a11y/muny/releases).
Once installed, Muny updates itself.

### First launch

Muny is not yet signed with an Apple Developer ID or a Windows certificate, so each system asks
you to confirm the first time. You only do this once.

- **macOS 15 or later:** open Muny, choose **Done** when macOS says it could not verify the app,
  then go to **System Settings → Privacy & Security**, scroll to **Security**, and choose
  **Open Anyway**.
- **macOS 11 to 14:** Control-click Muny in Applications and choose **Open**, then **Open** again.
- **Windows:** if "Windows protected your PC" appears, choose **More info**, then **Run anyway**.

The steps in full, and a one-line Terminal alternative, are in [docs/FIRST_LAUNCH.md](docs/FIRST_LAUNCH.md).

## What it looks like

<p align="center">
  <img src="docs/screenshots/sheet-dark-macos.png" alt="A sheet in Muny on macOS, dark theme: a trip budget, percentages, unit conversions, equations, live prices, and three lines in plain English with how each was read." width="760">
</p>

<p align="center">
  <img src="docs/screenshots/sheet-light-windows.png" alt="The welcome sheet on Windows, light theme." width="760">
</p>

The same layout, type and colours on both systems; only the window buttons differ. (Prices in
these pictures are sample data.)

## What you can type

| You type                        | You get                     |
| ------------------------------- | --------------------------- |
| `2 + 3 * 4`                     | `14`                        |
| `0.1 + 0.2`                     | `0.3` — exact decimals      |
| `(1 + 2)(3 + 4)`                | `21`                        |
| `5k + 2.5M`                     | `2,505,000`                 |
| `20% of 150`                    | `30`                        |
| `$80 - 15%`                     | `$68.00`                    |
| `25 is what % of 200`           | `12.5%`                     |
| `5 km in miles`                 | `3.11 mi`                   |
| `72 °F in °C`                   | `22.22 °C`                  |
| `1.5 hours + 45 min`            | `2 h 15 min`                |
| `today + 3 weeks`               | the date, three weeks on    |
| `3pm in Tokyo`                  | your 3 pm, on Tokyo's clock |
| `0xFF + 0b1010`                 | `265`                       |
| `255 in hex`                    | `0xFF`                      |
| `sin(30°) + sqrt(16)`           | `4.5`                       |
| `rent = $1450`                  | `$1,450.00`                 |
| `labor cost = 40 * $65`         | `$2,600.00`                 |
| `sum` · `avg` · `prev`          | the lines above             |
| `f(x) = 2x^2 + 3x - 5` · `f(4)` | `39`                        |
| `solve x^2 - 5x + 6 = 0`        | `x = 2, x = 3`              |
| `solve cos(x) = x`              | `x ≈ 0.7391`                |
| `pmt(400k, 6.5%, 30 years)`     | `$2,528.27` a month         |
| `100 USD in EUR`                | at today's rate             |
| `1 BTC in USD`                  | the current price           |
| `10 AAPL + 5 MSFT in EUR`       | a portfolio, in euros       |
| `nvidia in GBP`                 | a share, by company name    |
| `S&P 500`                       | the index level             |

More:

- **Arithmetic** in exact decimals, with `^`, `mod`, factorials, implied multiplication and words
  (`12 times 4`, `100 divided by 8`).
- **Units** for length, mass, volume, area, temperature, time, speed, data (`KB` and `KiB` are
  different), angle, energy, power, pressure, and CSS (`px`, `pt`, `em`, `rem`). Compound units
  such as `km/h` work, and a calculation can carry on after a conversion: `120 EUR in USD + 15%`.
- **Dates and times:** `days until 25 Dec`, `now in London`, time zones by city or abbreviation,
  and Unix timestamps (`1700000000 as date`, `now as unix`).
- **Labels, comments and headings:** `Rent: 1200` ignores the label, `//` starts a comment, `#`
  starts a heading. `sum` and `avg` cover the block above, back to the last blank line or heading.
- **Solver:** linear, quadratic and polynomial equations, systems of linear equations on
  consecutive lines, and a numeric search for the rest. Approximate answers are marked `≈`.
- **A keypad** with Basic, Scientific and Programmer layouts that types into the sheet, so the
  sheet is the history tape.
- **Sheets** are plain text files in a folder you choose, so iCloud Drive, Dropbox or OneDrive
  keep them in sync. Search across all of them, pin the ones you use, export to text, Markdown,
  CSV or PDF.
- **Quick entry:** a shortcut (⌥⇧N or Alt+Shift+N, changeable) opens a one-line calculator over
  whatever you are doing; Enter copies the answer.

<p align="center">
  <img src="docs/screenshots/quick-entry.png" alt="Quick entry: one line, one answer." width="520">
</p>

Names can be several words: after `kitchen cabinets = $4,500`, write `kitchen cabinets * 2` in any
case. Well-known company names (`apple`, `nvidia`, `home depot`) mean that company's stock.

When a name could mean several things, yours wins: variables first, then functions and units,
then company names and tickers. So `cost = 500` is your number even though COST is Costco's
ticker. Write `$AAPL` to say "ticker" outright.

## Live prices

Everything works the moment you install Muny, with no account and no key.

| What               | Where it comes from                                                                                                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Currencies         | European Central Bank reference rates through [Frankfurter](https://frankfurter.dev); Coinbase and [currency-api](https://github.com/fawazahmed0/exchange-api) for currencies the ECB does not publish |
| Crypto             | [Coinbase](https://www.coinbase.com) public prices                                                                                                                                                     |
| Shares and indices | Yahoo Finance's public feed, unless you add a key — see below                                                                                                                                          |

**About share and index prices.** They come from Yahoo Finance's public feed, and you should
know what that is. The feed is unofficial: Yahoo does not document it, its terms do not permit
automated access without permission, prices may be delayed, and it can stop working without
notice. Muny asks it as little as it can — once a minute at most, less when a market is closed —
and when it does not answer you see the last saved price, marked as out of date.

If it keeps failing, Muny suggests the dependable alternative: a free API key from
[Finnhub](https://finnhub.io), [Twelve Data](https://twelvedata.com) or
[Alpha Vantage](https://www.alphavantage.co), added in Settings → Live data. A key is stored in
your system keychain and is always used first. You can switch the Yahoo feed off in the same
place.

Every live value carries a small dot. Hover over it for the source, the time of the price and
whether the market is open. Prices refresh every minute while the window is in front (you can
change that), and ⌘R / Ctrl+R refreshes at once. With no network, Muny shows the last price it
saved, clearly marked as out of date — never a blank and never an old number passed off as new.

<p align="center">
  <img src="docs/screenshots/live-price.png" alt="Hovering over a live value shows full precision, the source and the time." width="760">
</p>

Prices may be delayed. Nothing in Muny is investment advice.

## Plain English, with AI on your own computer

Muny can read lines the calculator cannot. In Settings → AI assist, choose where the AI runs:

- **Built-in (free, private).** One click downloads a small model, Qwen3 1.7B (about 1.1 GB), and
  [llama.cpp](https://github.com/ggml-org/llama.cpp) to run it. They run on your computer, with
  network access switched off, in about 2 GB of memory. On Apple Silicon Macs they use the
  graphics chip; on Windows and Intel Macs, the processor.
- **LM Studio or Ollama (free, private).** If you already run one of them, point Muny at its
  server and pick any model you have.
- **Anthropic API (your key, billed).** The most capable option, for people who have a key.

```text
tip 18% on $64.50 split 3 ways                    $25.37
    AI  read as: ($64.50 + 18%) / 3
how much are 12 shares of nvidia in pounds        £1,331.48
    AI  read as: 12 NVDA in GBP
monthly payment on 400k at 6.5% over 30 years     $2,528.27
    AI  read as: pmt(400k, 6.5%, 30 years)
```

The model is a translator, never a calculator. It turns your line into one of Muny's own
expressions, which is shown beside the line; Muny then works out the number, so the answer is
exact and you can see how it was reached. Press Tab, or click the reading, to replace your line
with it.

- **It cannot invent numbers.** A reading is thrown away unless every number in it is one you
  wrote, in figures or in words. Prices and exchange rates always come from Muny's own sources.
- **What is sent:** the one line, after you pause typing, and the _names_ of any variables and
  functions on your sheet that the line mentions. Never their values, never other lines. With the built-in model or a
  local server, it stays on your computer. With Anthropic, it goes from your computer to
  Anthropic using your key, and usage is billed to your Anthropic account.
- **Until one of the three is set up, or with the switch off, nothing is sent** and everything
  else works.

**How well the built-in model does.** Muny's choice of model was made by running 30 plain-English
lines through Muny's own engine and checking each answer (on an M2 Pro Mac, through LM Studio's
llama.cpp engine, with `packages/engine/test/llm-bench.test.ts`):

| Model (4-bit) | Size   | Right    | Time per line |
| ------------- | ------ | -------- | ------------- |
| Qwen3 1.7B    | 1.1 GB | 22–23/30 | about 0.5 s   |
| Gemma 3 1B    | 0.8 GB | 14/30    | about 0.4 s   |

A small model reads most everyday lines (currency and share conversions, discounts, splits, loan
payments, unit conversions) and misreads some (a missing bracket in "split 3 ways", "add 15
percent" written as a division). The reading is always shown beside the line, so a misreading is
visible, and an answer with a number you did not write is thrown away.

For Anthropic, the model is `claude-opus-5-5` at low effort by default; Settings also offers
`claude-sonnet-5-5` and `claude-haiku-5-5`.

**How long Anthropic takes.** Not measured yet: no API key was available when this release was
built, so that path was tested against a local stand-in for the API. With a key, this prints the
round-trip time for all three models through the real app:

```bash
ANTHROPIC_API_KEY=… node scripts/llm-latency.mjs --app /Applications/Muny.app
```

## Shortcuts

The same on both systems, with ⌘ on a Mac and Ctrl on Windows.

| Shortcut     | Does                                 |
| ------------ | ------------------------------------ |
| ⌘N           | New sheet                            |
| ⌘F           | Search all sheets                    |
| ⌘⌥↓ / ⌘⌥↑    | Next / previous sheet                |
| ⌘E           | Export the sheet                     |
| ⌘⇧C          | Copy the result of this line         |
| ⌘⇧L          | Copy this line with its result       |
| ⌘⇧A          | Copy the whole sheet with results    |
| Tab          | Accept a suggestion or an AI reading |
| ⌘R           | Refresh live prices                  |
| ⌘\\          | Show or hide the list of sheets      |
| ⌘K           | Show or hide the keypad              |
| ⌘= / ⌘- / ⌘0 | Larger, smaller, normal text         |
| ⌘,           | Settings                             |
| ⌘/           | The list of shortcuts                |
| ⌥⇧N          | Quick entry, from any app            |

## Privacy

No telemetry, no analytics, no account. Muny contacts only:

- the price sources above, with the currency codes and ticker symbols on your sheet;
- GitHub, to look for a new version;
- for the built-in AI, once, when you click Download: GitHub (the llama.cpp engine) and Hugging
  Face (the model), each checked against a fingerprint built into Muny;
- Anthropic, only if you choose it for AI assist and add a key, as described above.

Your sheets are text files on your own disk. API keys are kept in the macOS Keychain or the
Windows Credential Manager and are never written to a file or shown again.

## Build it yourself

You need Node 22 or later and a stable Rust toolchain from [rustup.rs](https://rustup.rs).

```bash
git clone https://github.com/yzyfw6m92g-a11y/muny.git
cd muny
npm install
npm run dev                     # run the app with live reload
npm run tauri -- build          # build an installer for this computer
```

[CONTRIBUTING.md](CONTRIBUTING.md) describes the layout and the checks. In short:

```bash
npm run check                   # formatting, lint, types, unit tests
npm run test:visual             # every key screen in WebKit and Chromium, compared
node scripts/e2e.mjs --app apps/desktop/src-tauri/target/debug/muny   # the real app, end to end
```

## How it is tested

- **More than 800 golden cases** (`packages/engine/test/golden.txt`), one `expression → result` per
  line, run on macOS and Windows on every change.
- **The two web engines are compared.** macOS shows Muny with WebKit and Windows with Chromium,
  so every key screen is rendered in both and must match within a pixel in layout.
- **The real app is driven end to end** on macOS and Windows runners: the sheet above, quick
  entry, the tray, sheets and exports, the keypad, launch at login, and AI assist against a
  stand-in for the API.

## Credits

- Typefaces: [Inter](https://rsms.me/inter/) by Rasmus Andersson and
  [JetBrains Mono](https://www.jetbrains.com/lp/mono/) by JetBrains, both under the SIL Open Font
  License.
- Built with [Tauri](https://tauri.app), [CodeMirror](https://codemirror.net),
  [Preact](https://preactjs.com) and [decimal.js](https://mikemcl.github.io/decimal.js/).
- Exchange rates: European Central Bank, through Frankfurter. Company names: the Nasdaq Trader
  symbol directory. Full list in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Muny is a new, independent project. It is not affiliated with Numi, Soulver or any other
calculator app.

[MIT licence](LICENSE) · [Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md)
