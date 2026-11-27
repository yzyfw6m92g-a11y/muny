#!/usr/bin/env node
// Builds the ticker list used for autocomplete (company name → symbol) from the Nasdaq Trader
// symbol directory, which lists every security on the US exchanges.
//
//   node scripts/gen-tickers.mjs              download the directory and rebuild the list
//   node scripts/gen-tickers.mjs <dir>        use nasdaqlisted.txt / otherlisted.txt from <dir>
//
// Output: apps/desktop/public/data/tickers.json — [[symbol, name], …], best-known names first.

import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const SOURCE = "https://www.nasdaqtrader.com/dynamic/symdir";

async function load(name) {
  const local = process.argv[2];
  if (local) return readFileSync(join(local, `${name}.txt`), "utf8");
  const response = await fetch(`${SOURCE}/${name}.txt`);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return response.text();
}

function rows(text) {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const columns = header.split("|");
  return lines
    .filter((line) => !line.startsWith("File Creation Time"))
    .map((line) =>
      Object.fromEntries(line.split("|").map((value, i) => [columns[i], value.trim()])),
    );
}

// Securities that are not what someone means by a company's ticker.
const NOT_SHARES =
  /\b(warrants?|units?|rights?|preferred|preference|notes?|debentures?|bonds?|subordinated|contingent value|trust preferred|depositary shares? each representing a 1\/)\b|%/i;

const TYPE_SUFFIX =
  /[\s,]+(?:(class [a-z])\s+)?(?:common stock|common shares?|ordinary shares?|shares? of beneficial interest|common units?(?: representing.*)?|american depositary (?:shares?|receipts?).*|depositary (?:shares?|receipts?).*|sponsored adr.*|ads(?:\b.*)?|capital stock|(?:new )?common stock)\s*(?:\(.*\))?$/i;

function cleanName(raw) {
  let name = raw.replace(/\s+/g, " ").trim();
  // "Apple Inc. - Common Stock" (Nasdaq) or "Agilent Technologies, Inc. Common Stock" (others)
  const dash = name.indexOf(" - ");
  let cls = "";
  if (dash > 0) {
    const kind = name.slice(dash + 3);
    cls = /\bclass ([a-z])\b/i.exec(kind)?.[1] ?? "";
    name = name.slice(0, dash);
  } else {
    const m = TYPE_SUFFIX.exec(name);
    if (m) {
      cls = /class ([a-z])/i.exec(m[1] ?? "")?.[1] ?? "";
      name = name.slice(0, m.index);
    }
  }
  name = name.replace(/[\s,]+$/, "");
  if (cls) name += ` (Class ${cls.toUpperCase()})`;
  return name.length > 64 ? `${name.slice(0, 63).trimEnd()}…` : name;
}

// Shown first when a search matches several names equally well.
const WELL_KNOWN = (
  "NVDA AAPL MSFT AMZN GOOGL GOOG META TSLA BRK.B AVGO JPM LLY V UNH XOM MA COST HD PG JNJ WMT NFLX BAC " +
  "ORCL CRM ABBV CVX KO MRK AMD PEP ADBE TMO LIN ACN MCD CSCO ABT WFC IBM GE DHR QCOM TXN INTU VZ DIS " +
  "AMGN PM CAT NOW PFE ISRG SPGI GS AXP NEE MS RTX UBER T LOW HON BKNG UNP AMAT PGR BLK NKE SYK C TJX " +
  "VRTX SCHW BA ELV ETN LMT MDT BSX PLTR PANW ADP CB GILD ADI DE SBUX MU INTC LRCX KLAC BMY UPS MO SO " +
  "SHW ICE CI DUK MDLZ PYPL SNPS CDNS ZTS CME EQIX WM MCO AON ITW CMG PNC USB TGT ABNB CL CSX MMM GM F " +
  "COIN SHOP SNOW CRWD SPOT ARM TSM ASML NVO BABA TM SAP SONY SHEL BP UL RY TD HSBC " +
  "SPY VOO IVV QQQ VTI VEA VWO IWM GLD SLV TLT BND AGG ARKK DIA XLK XLF XLE SCHD VNQ VXUS VT"
).split(" ");

const [nasdaq, other] = await Promise.all([load("nasdaqlisted"), load("otherlisted")]);
const found = new Map();
const add = (symbol, rawName, etf) => {
  if (!/^[A-Z]{1,5}(\.[A-Z])?$/.test(symbol) || found.has(symbol)) return;
  if (etf !== "Y" && NOT_SHARES.test(rawName)) return;
  const name = cleanName(rawName);
  if (name) found.set(symbol, name);
};
for (const r of rows(nasdaq)) {
  if (r["Test Issue"] === "Y" || r["Financial Status"] === "Q") continue;
  add(r.Symbol, r["Security Name"], r.ETF);
}
for (const r of rows(other)) {
  if (r["Test Issue"] === "Y") continue;
  add(r["ACT Symbol"], r["Security Name"], r.ETF);
}

const rank = new Map(WELL_KNOWN.map((symbol, i) => [symbol, i]));
const list = [...found].sort(
  ([a], [b]) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9) || a.localeCompare(b),
);
const missing = WELL_KNOWN.filter((symbol) => !found.has(symbol));
if (missing.length) console.warn(`gen-tickers: not in the directory: ${missing.join(", ")}`);

const dir = join(root, "apps/desktop/public/data");
mkdirSync(dir, { recursive: true });
const json = `[\n${list.map((pair) => JSON.stringify(pair)).join(",\n")}\n]\n`;
writeFileSync(join(dir, "tickers.json"), json);
console.log(`gen-tickers: ${list.length} symbols, ${(json.length / 1024).toFixed(0)} KB`);
for (const symbol of ["AAPL", "NVDA", "GOOGL", "BRK.B", "SPY", "A", "TSM", "SHEL"]) {
  console.log(`  ${symbol.padEnd(6)} ${found.get(symbol) ?? "(missing)"}`);
}
