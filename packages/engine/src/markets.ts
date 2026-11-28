// Names the engine recognises for live market data. The engine only decides *what* is being
// asked for (`INDEX:SPX`, `STOCK:AAPL`); fetching is the host application's job.

export interface IndexInfo {
  id: string;
  name: string;
  aliases: string[];
}

export const INDICES: IndexInfo[] = [
  { id: "SPX", name: "S&P 500", aliases: ["S&P 500", "S&P500", "SP500", "SP 500", "SPX", "S&P"] },
  { id: "NDX", name: "Nasdaq 100", aliases: ["Nasdaq 100", "Nasdaq100", "NDX"] },
  { id: "IXIC", name: "Nasdaq Composite", aliases: ["Nasdaq Composite", "Nasdaq", "IXIC"] },
  {
    id: "DJI",
    name: "Dow Jones Industrial Average",
    aliases: ["Dow Jones Industrial Average", "Dow Jones", "Dow", "DJIA", "DJI"],
  },
  { id: "RUT", name: "Russell 2000", aliases: ["Russell 2000", "RUT"] },
  { id: "VIX", name: "CBOE Volatility Index", aliases: ["VIX"] },
  { id: "FTSE", name: "FTSE 100", aliases: ["FTSE 100", "FTSE100", "FTSE", "UKX"] },
  { id: "DAX", name: "DAX", aliases: ["DAX 40", "DAX"] },
  { id: "CAC", name: "CAC 40", aliases: ["CAC 40", "CAC40", "CAC"] },
  {
    id: "STOXX50E",
    name: "Euro Stoxx 50",
    aliases: ["Euro Stoxx 50", "EuroStoxx 50", "Eurostoxx50", "STOXX 50", "SX5E"],
  },
  { id: "IBEX", name: "IBEX 35", aliases: ["IBEX 35", "IBEX35", "IBEX"] },
  { id: "FTSEMIB", name: "FTSE MIB", aliases: ["FTSE MIB"] },
  { id: "AEX", name: "AEX", aliases: ["AEX"] },
  { id: "SMI", name: "Swiss Market Index", aliases: ["SMI"] },
  { id: "N225", name: "Nikkei 225", aliases: ["Nikkei 225", "Nikkei225", "Nikkei", "N225"] },
  { id: "HSI", name: "Hang Seng", aliases: ["Hang Seng Index", "Hang Seng", "HSI"] },
  { id: "SSEC", name: "Shanghai Composite", aliases: ["Shanghai Composite", "SSE Composite"] },
  { id: "KOSPI", name: "KOSPI", aliases: ["KOSPI"] },
  { id: "SENSEX", name: "BSE Sensex", aliases: ["BSE Sensex", "Sensex"] },
  { id: "NIFTY", name: "Nifty 50", aliases: ["Nifty 50", "Nifty50", "Nifty"] },
  {
    id: "TSX",
    name: "S&P/TSX Composite",
    aliases: ["S&P/TSX Composite", "S&P/TSX", "TSX Composite", "TSX"],
  },
  { id: "ASX200", name: "S&P/ASX 200", aliases: ["S&P/ASX 200", "ASX 200", "ASX200"] },
  { id: "BOVESPA", name: "Bovespa", aliases: ["Ibovespa", "Bovespa"] },
];

const byAlias = new Map<string, IndexInfo>();
const patterns: string[] = [];
for (const index of INDICES) {
  for (const alias of index.aliases) {
    byAlias.set(alias.toLowerCase().replace(/\s+/g, ""), index);
    patterns.push(alias.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&").replace(/\s+/g, "\\s?"));
  }
}
patterns.sort((a, b) => b.length - a.length);

/** Sticky, case-insensitive matcher for any index alias at `lastIndex`. */
export const INDEX_PATTERN = new RegExp(`(?:${patterns.join("|")})(?![\\p{L}\\p{N}_])`, "iuy");

export function indexFromAlias(text: string): IndexInfo | undefined {
  return byAlias.get(text.toLowerCase().replace(/\s+/g, ""));
}

/**
 * Company names that mean the company's stock (`apple` → AAPL, `home depot` → HD), in any case.
 * Kept to well-known names that are not everyday words: `target`, `gap`, `shell`, `delta` and
 * the like are left out, because a sheet is far more likely to mean the word. A name the sheet
 * defines always wins, so `apple = 3` is still a variable.
 */
export const COMPANIES: Record<string, string> = {
  apple: "AAPL",
  microsoft: "MSFT",
  nvidia: "NVDA",
  amazon: "AMZN",
  alphabet: "GOOGL",
  google: "GOOGL",
  meta: "META",
  "meta platforms": "META",
  facebook: "META",
  tesla: "TSLA",
  berkshire: "BRK.B",
  "berkshire hathaway": "BRK.B",
  broadcom: "AVGO",
  jpmorgan: "JPM",
  "jp morgan": "JPM",
  visa: "V",
  mastercard: "MA",
  walmart: "WMT",
  costco: "COST",
  exxon: "XOM",
  "exxon mobil": "XOM",
  exxonmobil: "XOM",
  chevron: "CVX",
  oracle: "ORCL",
  netflix: "NFLX",
  intel: "INTC",
  amd: "AMD",
  "advanced micro devices": "AMD",
  qualcomm: "QCOM",
  micron: "MU",
  "texas instruments": "TXN",
  cisco: "CSCO",
  ibm: "IBM",
  adobe: "ADBE",
  salesforce: "CRM",
  palantir: "PLTR",
  paypal: "PYPL",
  uber: "UBER",
  lyft: "LYFT",
  airbnb: "ABNB",
  doordash: "DASH",
  spotify: "SPOT",
  shopify: "SHOP",
  coinbase: "COIN",
  robinhood: "HOOD",
  disney: "DIS",
  nike: "NKE",
  starbucks: "SBUX",
  mcdonalds: "MCD",
  pepsico: "PEP",
  pepsi: "PEP",
  "coca cola": "KO",
  cocacola: "KO",
  "home depot": "HD",
  lowes: "LOW",
  boeing: "BA",
  "lockheed martin": "LMT",
  pfizer: "PFE",
  moderna: "MRNA",
  "eli lilly": "LLY",
  "johnson and johnson": "JNJ",
  "procter and gamble": "PG",
  unitedhealth: "UNH",
  verizon: "VZ",
  comcast: "CMCSA",
  "bank of america": "BAC",
  "goldman sachs": "GS",
  "morgan stanley": "MS",
  "wells fargo": "WFC",
  citigroup: "C",
  "american express": "AXP",
  ford: "F",
  "general motors": "GM",
  "general electric": "GE",
  toyota: "TM",
  sony: "SONY",
  tsmc: "TSM",
  "taiwan semiconductor": "TSM",
  alibaba: "BABA",
  ebay: "EBAY",
  etsy: "ETSY",
  pinterest: "PINS",
  reddit: "RDDT",
  rivian: "RIVN",
  gamestop: "GME",
  fedex: "FDX",
  caterpillar: "CAT",
  honeywell: "HON",
  chipotle: "CMG",
};

/** The ticker a company name stands for, from words already in lower case and single-spaced. */
export function companySymbol(name: string): string | undefined {
  return Object.hasOwn(COMPANIES, name) ? COMPANIES[name] : undefined;
}

/**
 * A bare word that may be a stock ticker: two to five capitals, optionally a class suffix
 * (`BRK.B`). One-letter tickers need the explicit form (`$F`) because lone capitals are far more
 * often variables.
 */
export const TICKER_WORD = /^[A-Z]{2,5}(?:\.[A-Z]{1,2})?$/;

export const liveKey = {
  fx: (code: string) => `FX:${code}`,
  crypto: (code: string) => `CRYPTO:${code}`,
  stock: (symbol: string) => `STOCK:${symbol.toUpperCase()}`,
  index: (id: string) => `INDEX:${id}`,
};
