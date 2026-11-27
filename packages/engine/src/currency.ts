import { ONE } from "./decimal";
import type { EngineSettings, Unit, UnitDef } from "./types";
import { DIM, registerUnit } from "./units";

export interface CurrencyInfo {
  code: string;
  name: string;
  decimals: number;
  crypto: boolean;
}

// ISO 4217: code, minor-unit digits (when not 2), name.
const FIAT = `
AED UAE dirham|AFN Afghan afghani|ALL Albanian lek|AMD Armenian dram|ANG Netherlands Antillean guilder
AOA Angolan kwanza|ARS Argentine peso|AUD Australian dollar|AWG Aruban florin|AZN Azerbaijani manat
BAM Bosnia-Herzegovina convertible mark|BBD Barbadian dollar|BDT Bangladeshi taka|BGN Bulgarian lev
BHD:3 Bahraini dinar|BIF:0 Burundian franc|BMD Bermudian dollar|BND Brunei dollar|BOB Bolivian boliviano
BRL Brazilian real|BSD Bahamian dollar|BTN Bhutanese ngultrum|BWP Botswana pula|BYN Belarusian ruble
BZD Belize dollar|CAD Canadian dollar|CDF Congolese franc|CHF Swiss franc|CLP:0 Chilean peso
CNY Chinese yuan|COP Colombian peso|CRC Costa Rican colón|CUP Cuban peso|CVE Cape Verdean escudo
CZK Czech koruna|DJF:0 Djiboutian franc|DKK Danish krone|DOP Dominican peso|DZD Algerian dinar
EGP Egyptian pound|ERN Eritrean nakfa|ETB Ethiopian birr|EUR Euro|FJD Fijian dollar
FKP Falkland Islands pound|GBP Pound sterling|GEL Georgian lari|GHS Ghanaian cedi|GIP Gibraltar pound
GMD Gambian dalasi|GNF:0 Guinean franc|GTQ Guatemalan quetzal|GYD Guyanese dollar|HKD Hong Kong dollar
HNL Honduran lempira|HTG Haitian gourde|HUF Hungarian forint|IDR Indonesian rupiah|ILS Israeli new shekel
INR Indian rupee|IQD:3 Iraqi dinar|IRR Iranian rial|ISK:0 Icelandic króna|JMD Jamaican dollar
JOD:3 Jordanian dinar|JPY:0 Japanese yen|KES Kenyan shilling|KGS Kyrgyzstani som|KHR Cambodian riel
KMF:0 Comorian franc|KRW:0 South Korean won|KWD:3 Kuwaiti dinar|KYD Cayman Islands dollar
KZT Kazakhstani tenge|LAK Lao kip|LBP Lebanese pound|LKR Sri Lankan rupee|LRD Liberian dollar
LSL Lesotho loti|LYD:3 Libyan dinar|MAD Moroccan dirham|MDL Moldovan leu|MGA Malagasy ariary
MKD Macedonian denar|MMK Myanmar kyat|MNT Mongolian tögrög|MOP Macanese pataca|MRU Mauritanian ouguiya
MUR Mauritian rupee|MVR Maldivian rufiyaa|MWK Malawian kwacha|MXN Mexican peso|MYR Malaysian ringgit
MZN Mozambican metical|NAD Namibian dollar|NGN Nigerian naira|NIO Nicaraguan córdoba|NOK Norwegian krone
NPR Nepalese rupee|NZD New Zealand dollar|OMR:3 Omani rial|PAB Panamanian balboa|PEN Peruvian sol
PGK Papua New Guinean kina|PHP Philippine peso|PKR Pakistani rupee|PLN Polish złoty|PYG:0 Paraguayan guaraní
QAR Qatari riyal|RON Romanian leu|RSD Serbian dinar|RUB Russian ruble|RWF:0 Rwandan franc
SAR Saudi riyal|SBD Solomon Islands dollar|SCR Seychellois rupee|SDG Sudanese pound|SEK Swedish krona
SGD Singapore dollar|SHP Saint Helena pound|SLE Sierra Leonean leone|SOS Somali shilling
SRD Surinamese dollar|SSP South Sudanese pound|STN São Tomé and Príncipe dobra|SYP Syrian pound
SZL Swazi lilangeni|THB Thai baht|TJS Tajikistani somoni|TMT Turkmenistan manat|TND:3 Tunisian dinar
TOP Tongan paʻanga|TRY Turkish lira|TTD Trinidad and Tobago dollar|TWD New Taiwan dollar
TZS Tanzanian shilling|UAH Ukrainian hryvnia|UGX:0 Ugandan shilling|USD US dollar|UYU Uruguayan peso
UZS Uzbekistani som|VES Venezuelan bolívar|VND:0 Vietnamese dong|VUV:0 Vanuatu vatu|WST Samoan tala
XAF:0 Central African CFA franc|XCD East Caribbean dollar|XOF:0 West African CFA franc|XPF:0 CFP franc
YER Yemeni rial|ZAR South African rand|ZMW Zambian kwacha|ZWG Zimbabwe gold
`;

// Major crypto assets. Kept to well-known symbols so that they rarely shadow a stock ticker.
const CRYPTO = `
BTC Bitcoin|ETH Ethereum|USDT Tether|USDC USD Coin|BNB BNB|SOL Solana|XRP XRP|ADA Cardano
DOGE Dogecoin|TRX TRON|TON Toncoin|DOT Polkadot|LTC Litecoin|BCH Bitcoin Cash|LINK Chainlink
AVAX Avalanche|SHIB Shiba Inu|XLM Stellar|ATOM Cosmos|XMR Monero|ALGO Algorand|AAVE Aave
HBAR Hedera|XTZ Tezos|POL Polygon|SUI Sui|NEAR NEAR Protocol|DAI Dai
`;

export const CURRENCIES = new Map<string, CurrencyInfo>();
for (const [table, crypto] of [
  [FIAT, false],
  [CRYPTO, true],
] as const) {
  for (const entry of table.split(/[|\n]/)) {
    const m = /^([A-Z]{3,5})(?::(\d))? (.+)$/.exec(entry.trim());
    if (!m) continue;
    CURRENCIES.set(m[1], {
      code: m[1],
      name: m[3],
      decimals: crypto ? 8 : m[2] ? Number(m[2]) : 2,
      crypto,
    });
  }
}

/** Codes accepted in lower case (`100 usd in eur`). Minor codes must be upper case. */
const LOWER_OK = new Set(
  (
    "USD EUR GBP JPY CAD AUD CHF CNY INR MXN BRL KRW SEK NOK DKK PLN NZD SGD HKD ZAR RUB CZK HUF " +
    "ILS AED SAR THB IDR MYR PHP TWD TRY BTC ETH USDT USDC SOL XRP ADA DOGE LTC BNB"
  ).split(" "),
);

/** Words for currencies. A trailing `(s)` adds the plural. */
const WORDS: Record<string, string[]> = {
  USD: ["us dollar(s)", "american dollar(s)"],
  EUR: ["euro(s)"],
  GBP: ["pound(s) sterling", "sterling", "british pound(s)", "quid"],
  JPY: ["yen", "japanese yen"],
  CNY: ["yuan", "renminbi", "rmb", "chinese yuan"],
  INR: ["rupee(s)", "indian rupee(s)"],
  KRW: ["won", "korean won"],
  CHF: ["franc(s)", "swiss franc(s)"],
  MXN: ["peso(s)", "mexican peso(s)"],
  BRL: ["real", "reais", "brazilian real"],
  RUB: ["ruble(s)", "rouble(s)"],
  TRY: ["lira", "liras", "turkish lira"],
  ILS: ["shekel(s)"],
  SEK: ["krona", "kronor", "swedish krona"],
  NOK: ["krone", "kroner", "norwegian krone"],
  DKK: ["danish krone", "danish kroner"],
  PLN: ["zloty", "złoty", "zł"],
  ZAR: ["rand"],
  THB: ["baht"],
  VND: ["dong"],
  MYR: ["ringgit"],
  IDR: ["rupiah"],
  AED: ["dirham(s)"],
  SAR: ["riyal(s)"],
  CAD: ["canadian dollar(s)"],
  AUD: ["australian dollar(s)", "aussie dollar(s)"],
  NZD: ["new zealand dollar(s)", "kiwi dollar(s)"],
  HKD: ["hong kong dollar(s)"],
  SGD: ["singapore dollar(s)"],
  BTC: ["bitcoin(s)"],
  ETH: ["ether", "ethereum"],
  DOGE: ["dogecoin(s)"],
  LTC: ["litecoin(s)"],
  SOL: ["solana"],
  ADA: ["cardano"],
};

const defs = new Map<string, UnitDef>();

/** The unit for a currency code, or undefined when the code is unknown. */
export function currencyUnit(code: string): UnitDef | undefined {
  const info = CURRENCIES.get(code);
  if (!info) return undefined;
  let def = defs.get(code);
  if (!def) {
    def = {
      id: code,
      dim: DIM.currency,
      factor: ONE,
      sym: code,
      kind: "currency",
      decimals: info.decimals,
      crypto: info.crypto,
    };
    defs.set(code, def);
  }
  return def;
}

export const asUnit = (def: UnitDef): Unit => ({ parts: [{ u: def, exp: 1 }] });

for (const info of CURRENCIES.values()) {
  const unit = asUnit(currencyUnit(info.code)!);
  registerUnit(unit, { syms: [info.code] });
  if (LOWER_OK.has(info.code)) registerUnit(unit, { names: [info.code.toLowerCase()] });
  registerUnit(unit, { names: WORDS[info.code] ?? [] });
}
// "pounds" is a mass first and sterling second; a conversion picks whichever fits.
registerUnit(asUnit(currencyUnit("GBP")!), { names: ["pound(s)"] });

// ── symbols ────────────────────────────────────────────────────────────────────────────────

const DOLLARS = new Set(
  "USD CAD AUD NZD SGD HKD MXN TWD BBD BMD BND BSD BZD FJD GYD JMD KYD LRD NAD SBD SRD TTD XCD ARS CLP COP UYU".split(
    " ",
  ),
);

/** The currency a bare `$` or the word "dollars" refers to. */
export function dollarCurrency(settings: EngineSettings): string {
  return DOLLARS.has(settings.defaultCurrency) ? settings.defaultCurrency : "USD";
}

const SYMBOL_CODES: Record<string, string> = {
  "€": "EUR",
  "£": "GBP",
  "₹": "INR",
  "₩": "KRW",
  "₽": "RUB",
  "₺": "TRY",
  "₪": "ILS",
  "₿": "BTC",
  "฿": "THB",
  "₫": "VND",
  "₴": "UAH",
  "₦": "NGN",
  "₱": "PHP",
  US$: "USD",
  C$: "CAD",
  CA$: "CAD",
  A$: "AUD",
  AU$: "AUD",
  NZ$: "NZD",
  HK$: "HKD",
  S$: "SGD",
  R$: "BRL",
  MX$: "MXN",
  NT$: "TWD",
};

/** Single-character currency symbols the lexer recognises. */
export const CURRENCY_SYMBOL_CHARS = "$€£¥₹₩₽₺₪₿฿₫₴₦₱";
/** Letter-prefixed dollar signs (`CA$`), longest first. */
export const PREFIXED_DOLLARS = [
  "US$",
  "CA$",
  "AU$",
  "NZ$",
  "HK$",
  "MX$",
  "NT$",
  "C$",
  "A$",
  "S$",
  "R$",
];

export function symbolCurrency(symbol: string, settings: EngineSettings): string | undefined {
  if (symbol === "$") return dollarCurrency(settings);
  if (symbol === "¥") return settings.defaultCurrency === "CNY" ? "CNY" : "JPY";
  return SYMBOL_CODES[symbol];
}

/** Words that mean "the default dollar": `dollars`, `bucks`. */
export function isDollarWord(word: string): boolean {
  return /^(dollars?|bucks?)$/i.test(word);
}

const DISPLAY_PREFIX: Record<string, string> = {
  USD: "US$",
  EUR: "€",
  GBP: "£",
  JPY: "¥",
  CNY: "CN¥",
  INR: "₹",
  KRW: "₩",
  RUB: "₽",
  TRY: "₺",
  ILS: "₪",
  THB: "฿",
  VND: "₫",
  UAH: "₴",
  NGN: "₦",
  PHP: "₱",
  CAD: "CA$",
  AUD: "A$",
  NZD: "NZ$",
  HKD: "HK$",
  SGD: "S$",
  MXN: "MX$",
  BRL: "R$",
  TWD: "NT$",
};

/** How to write an amount of `code`: a symbol in front, or the code behind. */
export function currencyAffix(
  code: string,
  settings: EngineSettings,
): { prefix: string } | { suffix: string } {
  if (code === dollarCurrency(settings)) return { prefix: "$" };
  if (code === "CNY" && settings.defaultCurrency === "CNY") return { prefix: "¥" };
  if (code === "JPY" && settings.defaultCurrency === "CNY") return { prefix: "JP¥" };
  const prefix = DISPLAY_PREFIX[code];
  return prefix ? { prefix } : { suffix: code };
}

/** Every currency, for autocomplete. */
export function currencyCatalog(): CurrencyInfo[] {
  return [...CURRENCIES.values()];
}
