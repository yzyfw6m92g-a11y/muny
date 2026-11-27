import type { Dec } from "./decimal";

// ── settings ───────────────────────────────────────────────────────────────────────────────

export interface EngineSettings {
  /** Maximum decimal places in results. `auto` is two places, or three significant digits below 1. */
  decimals: "auto" | number;
  rounding: "half-up" | "half-even";
  thousandsSep: "," | "." | " " | "'" | "";
  decimalSep: "." | ",";
  /** ISO code used for bare `$`, for finance helpers, and wherever a currency is implied. */
  defaultCurrency: string;
  /** How trig functions read a plain number. */
  angleUnit: "rad" | "deg";
  timeFormat: "12h" | "24h";
  /** CSS units: pixels per `em`/`rem`, and pixels per inch. */
  cssBasePx: number;
  cssPpi: number;
}

export const DEFAULT_SETTINGS: EngineSettings = {
  decimals: "auto",
  rounding: "half-up",
  thousandsSep: ",",
  decimalSep: ".",
  defaultCurrency: "USD",
  angleUnit: "rad",
  timeFormat: "12h",
  cssBasePx: 16,
  cssPpi: 96,
};

// ── units ──────────────────────────────────────────────────────────────────────────────────

/** Exponents over the base dimensions, in the order of `DIMS` in units.ts. */
export type DimVec = readonly number[];

export interface UnitDef {
  id: string;
  dim: DimVec;
  /** Multiply a value in this unit by `factor` to get the SI base value. Currencies ignore it. */
  factor: Dec;
  /** Optional divisor, so that factors such as 5/9 stay exact: base = value × factor ÷ div. */
  div?: Dec;
  /** Temperature scales: kelvin = (value + offset) × factor ÷ div. */
  offset?: Dec;
  /** Display symbol (`km`, `°C`), or the singular word for worded units (`day`). */
  sym: string;
  /** Plural word for worded units (`days`). */
  plural?: string;
  /** No space between the number and the symbol (`90°`). */
  tight?: boolean;
  kind?: "currency" | "temperature" | "time" | "angle" | "css";
  /** Currencies: display decimals, and whether it is a crypto asset. */
  decimals?: number;
  crypto?: boolean;
  /** Index into the time ladder (week, day, h, min, s, ms) for compound durations. */
  timeRank?: number;
}

export interface UnitPart {
  u: UnitDef;
  exp: number;
}

/** A possibly compound unit such as `km/h`: an ordered list of unit powers. */
export interface Unit {
  parts: UnitPart[];
  /** Familiar name for a compound unit while it is unmodified (`mph` for mi/h). */
  label?: string;
}

// ── values ─────────────────────────────────────────────────────────────────────────────────

export interface NumFormat {
  base?: 2 | 8 | 16;
  sci?: boolean;
  /** No digit grouping (Unix timestamps). */
  plain?: boolean;
  /** Show a duration as parts between two rungs of the time ladder (`2 h 15 min`). */
  timeParts?: { from: number; to: number };
}

export interface NumValue {
  kind: "num";
  n: Dec;
  unit: Unit | null;
  fmt?: NumFormat;
  /** Second reading of an ambiguous unit word (`pounds`: mass or sterling). */
  alt?: Unit;
}

export interface PctValue {
  kind: "pct";
  /** 20 for `20%`. */
  n: Dec;
}

export interface ZoneRef {
  /** IANA zone id. */
  id: string;
  /** How the user referred to it (`Tokyo`, `PST`). */
  label: string;
}

export interface DateValue {
  kind: "date";
  /** Epoch milliseconds. */
  t: number;
  show: "date" | "datetime" | "time";
  /** Write as ISO 8601 (`2026-12-18`). */
  iso?: boolean;
  /** Display zone when not the local one. */
  zone?: ZoneRef;
}

export type Value = NumValue | PctValue | DateValue;

// ── live data ──────────────────────────────────────────────────────────────────────────────

/**
 * A live quote. Keys are `FX:EUR` and `CRYPTO:BTC` (price of one unit in USD), `STOCK:AAPL`
 * (price in `currency`) and `INDEX:SPX` (level).
 */
export interface Quote {
  price: string | number;
  currency?: string;
  /** When the provider says the price was taken, epoch ms. */
  ts: number;
  source: string;
  name?: string;
  /** `daily` is a once-a-day reference rate (ECB); `24h` trades around the clock. */
  market?: "open" | "closed" | "delayed" | "24h" | "daily";
  /** True when this is a cached value that could not be refreshed. */
  stale?: boolean;
}

/**
 * `not_found`: no provider knows the symbol. `unavailable`: it could not be fetched and nothing
 * is cached. `no_source`: no provider is set up for this kind of symbol (stocks need a choice).
 */
export type QuoteState = Quote | { error: "not_found" | "unavailable" | "no_source" } | undefined;

export interface PriceBook {
  get(key: string): QuoteState;
  /** Changes whenever the entry for `key` changes; drives incremental re-evaluation. */
  version(key: string): number;
}

export const EMPTY_PRICES: PriceBook = { get: () => undefined, version: () => 0 };

// ── evaluation context and results ─────────────────────────────────────────────────────────

export interface EvalEnv {
  settings: EngineSettings;
  /** Current instant, epoch ms. */
  now: number;
  /** IANA id of the local time zone. */
  timeZone: string;
  prices: PriceBook;
  /**
   * Whether a capitalised word is a listed ticker, when the host has a symbol list. Used to
   * tell a ticker waiting for a data source (`AAPL`) from a plain word in capitals (`TODO`).
   */
  isKnownTicker?: (symbol: string) => boolean;
  /** Bump to make every cached line re-evaluate (for example once the symbol list has loaded). */
  epoch?: number;
  /**
   * LLM assist: the expression a line of plain language has been translated to, if the host
   * has one. The engine then calculates that expression in the line's place, so the number is
   * still the engine's own. Bump `epoch` when the answers change.
   */
  translate?: (line: string) => string | undefined;
}

export type HighlightClass =
  | "number"
  | "operator"
  | "unit"
  | "currency"
  | "variable"
  | "function"
  | "keyword"
  | "ticker"
  | "date"
  | "comment"
  | "header"
  | "label"
  | "unknown";

export interface Span {
  from: number;
  to: number;
  cls: HighlightClass;
}

export interface LiveRef {
  key: string;
  quote: Quote;
}

export type LineKind =
  /** Blank, comment, header, prose, or a statement with nothing to show. */
  | "empty"
  /** A result to display. */
  | "value"
  /** A genuinely invalid line: quiet marker, reason on hover. */
  | "error"
  /** Waiting for live data that has not arrived yet. */
  | "pending";

export interface LineResult {
  kind: LineKind;
  /** Display text for `value`. */
  text?: string;
  /** Full-precision text for hover. */
  full?: string;
  /** Reason for `error`, or what is being waited on for `pending`. */
  message?: string;
  /** The value, for totals and exports. */
  value?: Value;
  /** Live quotes this result depends on (directly or through variables). */
  live?: LiveRef[];
  /** True when any live input is stale. */
  stale?: boolean;
  /** True when a result is an approximation (numeric solver). */
  approx?: boolean;
  spans: Span[];
  /**
   * Plain language the deterministic parser could not read: a candidate for LLM translation.
   * Set on prose that mentions a number or asks a question, and on worded lines that fail to
   * parse.
   */
  language?: boolean;
  /** The expression this line was read as, when its result comes from an LLM translation. */
  reading?: string;
  /** The line reads `sum`, `avg` or `prev`, so totals leave it out to avoid double counting. */
  derived?: boolean;
  /** The line needs a stock or index price and no data source has been chosen yet. */
  needsSource?: boolean;
  /** Names this line defines. */
  defines?: string;
  /** A quiet hint shown where a result would be (earlier lines of a system of equations). */
  note?: string;
  /** Header or blank line: resets the block used by `sum`, `avg` and `prev`. */
  boundary?: boolean;
}
