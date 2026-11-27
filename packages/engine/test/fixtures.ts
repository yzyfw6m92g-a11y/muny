import {
  DEFAULT_SETTINGS,
  type EngineSettings,
  type EvalEnv,
  type PriceBook,
  type Quote,
  type QuoteState,
} from "../src/index";

/** A fixed instant so that date cases are deterministic: Friday 27 Nov 2026, 10:00 in New York. */
export const FIXED_NOW = Date.UTC(2026, 10, 27, 15, 0, 0);
export const FIXED_ZONE = "America/New_York";

const quote = (price: number, extra: Partial<Quote> = {}): Quote => ({
  price,
  ts: FIXED_NOW - 60_000,
  source: "fixture",
  ...extra,
});

/** Recorded-style prices. FX and crypto are the USD value of one unit. */
export const FIXTURE_QUOTES: Record<string, QuoteState> = {
  "FX:EUR": quote(1.1),
  "FX:GBP": quote(1.25),
  "FX:JPY": quote(0.0064),
  "FX:CAD": quote(0.72),
  "FX:CHF": quote(1.12),
  "FX:INR": quote(0.012),
  "FX:AUD": quote(0.65),
  "FX:MXN": quote(0.05),
  "CRYPTO:BTC": quote(95000, { market: "24h" }),
  "CRYPTO:ETH": quote(3200, { market: "24h" }),
  "STOCK:AAPL": quote(230, { currency: "USD", name: "Apple Inc.", market: "open" }),
  "STOCK:MSFT": quote(420, { currency: "USD", name: "Microsoft Corporation", market: "open" }),
  "STOCK:NVDA": quote(140, { currency: "USD", name: "NVIDIA Corporation", market: "open" }),
  "STOCK:F": quote(11.5, { currency: "USD", name: "Ford Motor Company", market: "closed" }),
  "STOCK:MS": quote(100, { currency: "USD", name: "Morgan Stanley" }),
  "STOCK:MO": quote(55, { currency: "USD", name: "Altria Group" }),
  "STOCK:ALL": quote(190, { currency: "USD", name: "The Allstate Corporation" }),
  "STOCK:SHEL": quote(26, { currency: "GBP", name: "Shell plc" }),
  "STOCK:OLD": quote(50, { currency: "USD", stale: true }),
  "STOCK:ZZZZ": { error: "not_found" },
  "STOCK:DOWN": { error: "unavailable" },
  "INDEX:SPX": quote(6000.5, { name: "S&P 500", market: "open" }),
  "INDEX:NDX": quote(21000, { name: "Nasdaq 100" }),
  "INDEX:DJI": quote(44000.75, { name: "Dow Jones Industrial Average" }),
  "INDEX:FTSE": quote(8300.25, { name: "FTSE 100" }),
  "INDEX:N225": quote(39000, { name: "Nikkei 225" }),
};

export function priceBook(
  quotes: Record<string, QuoteState> = FIXTURE_QUOTES,
  version = 1,
): PriceBook {
  return { get: (key) => quotes[key], version: (key) => (key in quotes ? version : 0) };
}

export function makeEnv(
  settings: Partial<EngineSettings> = {},
  extra: Partial<EvalEnv> = {},
): EvalEnv {
  return {
    settings: { ...DEFAULT_SETTINGS, ...settings },
    now: FIXED_NOW,
    timeZone: FIXED_ZONE,
    prices: priceBook(),
    ...extra,
  };
}
