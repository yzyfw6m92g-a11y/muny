import { d, PI, type Dec } from "./decimal";
import type { DimVec, Unit, UnitDef } from "./types";

// Base dimensions: length, mass, time, temperature, data, angle, currency.
export const DIMS = ["L", "M", "T", "Θ", "D", "A", "C"] as const;
const dim = (o: Partial<Record<(typeof DIMS)[number], number>>): DimVec =>
  DIMS.map((k) => o[k] ?? 0);

export const DIM = {
  none: dim({}),
  length: dim({ L: 1 }),
  area: dim({ L: 2 }),
  volume: dim({ L: 3 }),
  mass: dim({ M: 1 }),
  time: dim({ T: 1 }),
  temperature: dim({ Θ: 1 }),
  data: dim({ D: 1 }),
  dataRate: dim({ D: 1, T: -1 }),
  angle: dim({ A: 1 }),
  currency: dim({ C: 1 }),
  speed: dim({ L: 1, T: -1 }),
  frequency: dim({ T: -1 }),
  force: dim({ L: 1, M: 1, T: -2 }),
  energy: dim({ L: 2, M: 1, T: -2 }),
  power: dim({ L: 2, M: 1, T: -3 }),
  pressure: dim({ L: -1, M: 1, T: -2 }),
};

export const sameDim = (a: DimVec, b: DimVec) => a.every((x, i) => x === b[i]);
export const isDimless = (a: DimVec) => a.every((x) => x === 0);

// ── registry ───────────────────────────────────────────────────────────────────────────────

/** Case-sensitive symbols (`m`, `MB`, `Mb`). */
const SYMBOLS = new Map<string, Unit[]>();
/** Lower-cased words and phrases (`meters`, `nautical miles`). */
const NAMES = new Map<string, Unit[]>();
/** Longest phrase length, in words. */
let maxPhrase = 1;

const single = (u: UnitDef, exp = 1): Unit => ({ parts: [{ u, exp }] });

function add(map: Map<string, Unit[]>, key: string, unit: Unit, front = false) {
  const list = map.get(key);
  if (!list) map.set(key, [unit]);
  else if (front) list.unshift(unit);
  else list.push(unit);
}

interface Spec {
  /** Case-sensitive symbols. The first is the display symbol unless `sym` is given. */
  syms?: string[];
  /** Case-insensitive words; a trailing `(s)` or `(es)` adds the plural. */
  names?: string[];
  sym?: string;
  plural?: string;
  tight?: boolean;
  div?: number | string;
  offset?: number | string;
  kind?: UnitDef["kind"];
  timeRank?: number;
}

type Def = UnitDef;

function expandNames(names: string[]): string[] {
  const out: string[] = [];
  for (const n of names) {
    const m = /^(.*)\((s|es)\)$/.exec(n);
    if (m) out.push(m[1], m[1] + m[2]);
    else out.push(n);
  }
  return out;
}

function define(dimv: DimVec, factor: number | string | Dec, spec: Spec): Def {
  const sym = spec.sym ?? spec.syms?.[0] ?? expandNames(spec.names ?? [])[0];
  const def: Def = {
    id: sym,
    dim: dimv,
    factor: d(factor),
    sym,
    plural: spec.plural,
    tight: spec.tight,
    kind: spec.kind,
    timeRank: spec.timeRank,
  };
  if (spec.div != null) def.div = d(spec.div);
  if (spec.offset != null) def.offset = d(spec.offset);
  const unit = single(def);
  for (const s of spec.syms ?? []) add(SYMBOLS, s, unit);
  for (const n of expandNames(spec.names ?? [])) {
    add(NAMES, n.toLowerCase(), unit);
    maxPhrase = Math.max(maxPhrase, n.split(" ").length);
  }
  return def;
}

/**
 * A compound unit with a familiar label (`mph` = mi/h). Being compound, it cancels properly:
 * `60 mph * 2 h` is miles.
 */
function alias(label: string, parts: [sym: string, exp: number][], spec: Spec) {
  const unit: Unit = {
    parts: parts.map(([sym, exp]) => ({ u: SYMBOLS.get(sym)![0].parts[0].u, exp })),
    label,
  };
  for (const s of spec.syms ?? []) add(SYMBOLS, s, unit);
  for (const n of expandNames(spec.names ?? [])) add(NAMES, n.toLowerCase(), unit);
}

const PREFIXES: Record<string, [name: string, factor: string]> = {
  n: ["nano", "1e-9"],
  µ: ["micro", "1e-6"],
  m: ["milli", "1e-3"],
  c: ["centi", "1e-2"],
  d: ["deci", "1e-1"],
  h: ["hecto", "1e2"],
  k: ["kilo", "1e3"],
  M: ["mega", "1e6"],
  G: ["giga", "1e9"],
  T: ["tera", "1e12"],
  P: ["peta", "1e15"],
};

/** Define SI-prefixed variants of a base unit, e.g. `km`, `kilometer`, `kilometre`. */
function prefixed(
  dimv: DimVec,
  baseFactor: number | string,
  sym: string,
  words: string[],
  prefixes: string,
  extra: Spec = {},
) {
  for (const p of prefixes) {
    const [pname, pfactor] = PREFIXES[p];
    const syms = [p + sym];
    if (p === "µ") syms.push("u" + sym, "μ" + sym);
    define(dimv, d(baseFactor).times(pfactor), {
      ...extra,
      syms,
      names: words.map((w) => pname + w),
    });
  }
}

// ── length ─────────────────────────────────────────────────────────────────────────────────
export const METER = define(DIM.length, 1, { syms: ["m"], names: ["meter(s)", "metre(s)"] });
prefixed(DIM.length, 1, "m", ["meter(s)", "metre(s)"], "nµmcdk");
const INCH = define(DIM.length, "0.0254", { syms: ["in"], names: ["inch(es)"] });
define(DIM.length, "0.3048", { syms: ["ft"], names: ["foot", "feet"] });
define(DIM.length, "0.9144", { syms: ["yd"], names: ["yard(s)", "yds"] });
define(DIM.length, "1609.344", { syms: ["mi"], names: ["mile(s)"] });
define(DIM.length, 1852, { syms: ["nmi"], names: ["nautical mile(s)"] });
define(DIM.length, "9460730472580800", { syms: ["ly"], names: ["light year(s)", "lightyear(s)"] });
define(DIM.length, "149597870700", { syms: ["au"], names: ["astronomical unit(s)"] });
// CSS lengths. `px`, `em` and `rem` depend on settings; see `factorOf`.
const PX = define(DIM.length, 1, { syms: ["px"], names: ["pixel(s)"], kind: "css" });
const POINT = define(DIM.length, "0.0254", { syms: ["pt"], names: ["point(s)"], div: 72 });
const EM = define(DIM.length, 1, { syms: ["em"], kind: "css" });
const REM = define(DIM.length, 1, { syms: ["rem"], kind: "css" });

// ── mass ───────────────────────────────────────────────────────────────────────────────────
define(DIM.mass, "0.001", { syms: ["g"], names: ["gram(s)", "gramme(s)"] });
prefixed(DIM.mass, "0.001", "g", ["gram(s)", "gramme(s)"], "µmk");
add(NAMES, "kilo", SYMBOLS.get("kg")![0]);
add(NAMES, "kilos", SYMBOLS.get("kg")![0]);
add(SYMBOLS, "mcg", SYMBOLS.get("µg")![0]);
define(DIM.mass, 1000, { syms: ["t"], names: ["tonne(s)", "metric ton(s)"] });
define(DIM.mass, "0.028349523125", { syms: ["oz"], names: ["ounce(s)"] });
const POUND = define(DIM.mass, "0.45359237", { syms: ["lb", "lbs"], names: ["pound(s)"] });
define(DIM.mass, "6.35029318", { syms: ["st"], names: ["stone(s)"] });
define(DIM.mass, "907.18474", { sym: "ton", names: ["ton(s)", "short ton(s)"] });
define(DIM.mass, "0.0002", { syms: ["ct"], names: ["carat(s)"] });

// ── time ───────────────────────────────────────────────────────────────────────────────────
// Ranks index the ladder used for compound durations: week, day, h, min, s, ms.
export const SECOND = define(DIM.time, 1, {
  syms: ["s"],
  names: ["sec(s)", "second(s)"],
  kind: "time",
  timeRank: 4,
});
define(DIM.time, "1e-9", { syms: ["ns"], names: ["nanosecond(s)"], kind: "time" });
define(DIM.time, "1e-6", { syms: ["µs", "us", "μs"], names: ["microsecond(s)"], kind: "time" });
export const MILLISECOND = define(DIM.time, "1e-3", {
  syms: ["ms"],
  names: ["millisecond(s)"],
  kind: "time",
  timeRank: 5,
});
export const MINUTE = define(DIM.time, 60, {
  syms: ["min"],
  names: ["mins", "minute(s)"],
  kind: "time",
  timeRank: 3,
});
export const HOUR = define(DIM.time, 3600, {
  syms: ["h"],
  names: ["hr(s)", "hour(s)"],
  kind: "time",
  timeRank: 2,
});
export const DAY = define(DIM.time, 86400, {
  sym: "day",
  plural: "days",
  syms: ["d"],
  names: ["day(s)"],
  kind: "time",
  timeRank: 1,
});
export const WEEK = define(DIM.time, 604800, {
  sym: "week",
  plural: "weeks",
  names: ["wk(s)", "week(s)"],
  kind: "time",
  timeRank: 0,
});
export const MONTH = define(DIM.time, 2629746, {
  sym: "month",
  plural: "months",
  names: ["mo", "mos", "month(s)"],
  kind: "time",
});
export const YEAR = define(DIM.time, 31556952, {
  sym: "year",
  plural: "years",
  names: ["yr(s)", "year(s)"],
  kind: "time",
});
define(DIM.time, 315569520, {
  sym: "decade",
  plural: "decades",
  names: ["decade(s)"],
  kind: "time",
});
define(DIM.time, 3155695200, {
  sym: "century",
  plural: "centuries",
  names: ["century", "centuries"],
  kind: "time",
});
export const TIME_LADDER = [WEEK, DAY, HOUR, MINUTE, SECOND, MILLISECOND];

// ── temperature ────────────────────────────────────────────────────────────────────────────
// kelvin = (value + offset) × factor ÷ div
export const KELVIN = define(DIM.temperature, 1, {
  syms: ["K"],
  names: ["kelvin(s)"],
  kind: "temperature",
});
export const CELSIUS = define(DIM.temperature, 1, {
  syms: ["°C", "ºC", "C"],
  names: ["celsius", "centigrade", "degree(s) celsius", "deg c", "degc"],
  offset: "273.15",
  kind: "temperature",
});
export const FAHRENHEIT = define(DIM.temperature, 5, {
  syms: ["°F", "ºF", "F"],
  names: ["fahrenheit", "degree(s) fahrenheit", "deg f", "degf"],
  div: 9,
  offset: "459.67",
  kind: "temperature",
});

// ── data ───────────────────────────────────────────────────────────────────────────────────
define(DIM.data, 1, { sym: "bit", plural: "bits", syms: ["b"], names: ["bit(s)"] });
define(DIM.data, 8, { syms: ["B"], names: ["byte(s)"] });
{
  const dec: [string, string, string][] = [
    ["k", "kilo", "1e3"],
    ["M", "mega", "1e6"],
    ["G", "giga", "1e9"],
    ["T", "tera", "1e12"],
    ["P", "peta", "1e15"],
  ];
  const bin: [string, string, number][] = [
    ["Ki", "kibi", 10],
    ["Mi", "mebi", 20],
    ["Gi", "gibi", 30],
    ["Ti", "tebi", 40],
    ["Pi", "pebi", 50],
  ];
  for (const [p, name, f] of dec) {
    const P = p.toUpperCase();
    // Bytes: kB/KB, MB … ; all-lowercase (`mb`, `gb`) is read as bytes too.
    define(DIM.data, d(f).times(8), {
      sym: p === "k" ? "kB" : `${p}B`,
      syms: p === "k" ? ["kB", "KB"] : [`${p}B`],
      names: [`${name}byte(s)`, `${p}b`.toLowerCase()],
    });
    // Bits: kb/Kb, Mb … and kbit, Mbit.
    define(DIM.data, d(f), {
      sym: `${p}b`,
      syms: p === "k" ? ["Kb", "kbit", "Kbit"] : [`${p}b`, `${p}bit`],
      names: [`${name}bit(s)`, `${p}bit`.toLowerCase()],
    });
    // Rates.
    alias(
      `${p}bps`,
      [
        [p === "k" ? "Kb" : `${p}b`, 1],
        ["s", -1],
      ],
      {
        syms: [...new Set([`${p}bps`, `${P}bps`])],
        names: [`${p}bps`.toLowerCase()],
      },
    );
  }
  for (const [p, name, pow] of bin) {
    define(DIM.data, d(2).pow(pow).times(8), { syms: [`${p}B`], names: [`${name}byte(s)`] });
    define(DIM.data, d(2).pow(pow), { syms: [`${p}b`, `${p}bit`], names: [`${name}bit(s)`] });
  }
  alias(
    "bps",
    [
      ["b", 1],
      ["s", -1],
    ],
    { syms: ["bps"] },
  );
}

// ── angle ──────────────────────────────────────────────────────────────────────────────────
export const RADIAN = define(DIM.angle, 1, {
  syms: ["rad"],
  names: ["radian(s)"],
  kind: "angle",
});
export const DEGREE = define(DIM.angle, PI, {
  sym: "°",
  syms: ["°", "deg"],
  names: ["degree(s)", "degs"],
  div: 180,
  tight: true,
  kind: "angle",
});
define(DIM.angle, PI, { syms: ["grad", "gon"], names: ["gradian(s)"], div: 200, kind: "angle" });
define(DIM.angle, PI.times(2), {
  sym: "turn",
  plural: "turns",
  names: ["turn(s)", "rev(s)", "revolution(s)"],
  kind: "angle",
});

// ── area and volume (named units; `m²`, `sq ft`, `cubic m` are built in `lookupUnit`) ──────────
define(DIM.area, 10000, { syms: ["ha"], names: ["hectare(s)"] });
define(DIM.area, "4046.8564224", { sym: "acre", plural: "acres", names: ["acre(s)", "ac"] });
define(DIM.volume, "0.001", { syms: ["L", "l"], names: ["liter(s)", "litre(s)"] });
for (const [p, f] of [
  ["m", "1e-6"],
  ["c", "1e-5"],
  ["d", "1e-4"],
  ["k", "1"],
] as const) {
  define(DIM.volume, f, {
    syms: [`${p}L`, `${p}l`],
    names: [`${PREFIXES[p][0]}liter(s)`, `${PREFIXES[p][0]}litre(s)`],
  });
}
define(DIM.volume, "1e-6", { syms: ["cc"] });
define(DIM.volume, "0.003785411784", { syms: ["gal"], names: ["gallon(s)"] });
define(DIM.volume, "0.000946352946", { syms: ["qt"], names: ["quart(s)"] });
const PINT = define(DIM.volume, "0.000473176473", {
  sym: "pint",
  plural: "pints",
  names: ["pint(s)"],
});
define(DIM.volume, "0.0002365882365", { sym: "cup", plural: "cups", names: ["cup(s)"] });
define(DIM.volume, "0.0000295735295625", {
  sym: "fl oz",
  syms: ["floz"],
  names: ["fl oz", "fluid ounce(s)"],
});
define(DIM.volume, "0.00001478676478125", { syms: ["tbsp"], names: ["tablespoon(s)"] });
define(DIM.volume, "0.00000492892159375", { syms: ["tsp"], names: ["teaspoon(s)"] });
define(DIM.volume, "0.158987294928", { syms: ["bbl"], names: ["barrel(s)"] });
// `pt` is a typographic point first and a pint second; conversions pick whichever fits.
add(SYMBOLS, "pt", single(PINT));

// ── speed, frequency ───────────────────────────────────────────────────────────────────────
alias(
  "km/h",
  [
    ["km", 1],
    ["h", -1],
  ],
  { syms: ["kph", "kmh", "kmph"] },
);
alias(
  "mph",
  [
    ["mi", 1],
    ["h", -1],
  ],
  { syms: ["mph"] },
);
alias(
  "kn",
  [
    ["nmi", 1],
    ["h", -1],
  ],
  { syms: ["kn", "kt", "kts"], names: ["knot(s)"] },
);
alias(
  "fps",
  [
    ["ft", 1],
    ["s", -1],
  ],
  { syms: ["fps"] },
);
define(DIM.frequency, 1, { syms: ["Hz"], names: ["hertz"] });
prefixed(DIM.frequency, 1, "Hz", ["hertz"], "kMG");
define(DIM.frequency, 1, { syms: ["rpm"], div: 60 });

// ── force, energy, power, pressure ─────────────────────────────────────────────────────────
define(DIM.force, 1, { syms: ["N"], names: ["newton(s)"] });
prefixed(DIM.force, 1, "N", ["newton(s)"], "k");
define(DIM.force, "4.4482216152605", { syms: ["lbf"] });
define(DIM.energy, 1, { syms: ["J"], names: ["joule(s)"] });
prefixed(DIM.energy, 1, "J", ["joule(s)"], "kMG");
define(DIM.energy, "4.184", { syms: ["cal"], names: ["calorie(s)"] });
define(DIM.energy, 4184, { syms: ["kcal", "Cal"], names: ["kilocalorie(s)"] });
define(DIM.energy, 3600, { syms: ["Wh"], names: ["watt hour(s)"] });
for (const [p, f] of [
  ["k", "3.6e6"],
  ["M", "3.6e9"],
  ["G", "3.6e12"],
  ["T", "3.6e15"],
] as const) {
  define(DIM.energy, f, { syms: [`${p}Wh`], names: [`${PREFIXES[p][0]}watt hour(s)`, `${p}wh`] });
}
define(DIM.energy, "1.602176634e-19", { syms: ["eV"], names: ["electronvolt(s)"] });
define(DIM.energy, "1055.05585262", { syms: ["BTU", "btu"] });
define(DIM.power, 1, { syms: ["W"], names: ["watt(s)"] });
prefixed(DIM.power, 1, "W", ["watt(s)"], "mkMGT");
define(DIM.power, "745.69987158227022", { syms: ["hp"], names: ["horsepower"] });
define(DIM.pressure, 1, { syms: ["Pa"], names: ["pascal(s)"] });
prefixed(DIM.pressure, 1, "Pa", ["pascal(s)"], "hkMG");
define(DIM.pressure, 100000, { syms: ["bar"], names: ["bars"] });
define(DIM.pressure, 100, { syms: ["mbar"], names: ["millibar(s)"] });
define(DIM.pressure, 101325, { syms: ["atm"], names: ["atmosphere(s)"] });
define(DIM.pressure, "6894.757293168", { syms: ["psi"] });
define(DIM.pressure, "133.322387415", { syms: ["mmHg"], names: ["mmhg"] });
define(DIM.pressure, 101325, { syms: ["torr", "Torr"], div: 760 });
define(DIM.pressure, "3386.389", { syms: ["inHg"], names: ["inhg"] });

// ── lookup ─────────────────────────────────────────────────────────────────────────────────

const LENGTH_FOR_POWERS = () =>
  [...SYMBOLS.entries(), ...NAMES.entries()].filter(([, units]) =>
    units.some((u) => u.parts.length === 1 && sameDim(u.parts[0].u.dim, DIM.length)),
  );
let lengthKeys: Map<string, UnitDef> | undefined;
function lengthUnit(word: string): UnitDef | undefined {
  if (!lengthKeys) {
    lengthKeys = new Map();
    for (const [key, units] of LENGTH_FOR_POWERS()) {
      const u = units.find((x) => sameDim(x.parts[0].u.dim, DIM.length));
      if (u && !lengthKeys.has(key)) lengthKeys.set(key, u.parts[0].u);
    }
  }
  return lengthKeys.get(word) ?? lengthKeys.get(word.toLowerCase());
}

/**
 * Units a single word can mean, most likely first. Symbols are case-sensitive (`Mb` ≠ `MB`);
 * words are not (`Meters`).
 */
export function lookupUnit(word: string): Unit[] | undefined {
  const exact = SYMBOLS.get(word);
  const named = NAMES.get(word.toLowerCase());
  if (exact && named && named !== exact)
    return [...exact, ...named.filter((u) => !exact.includes(u))];
  if (exact ?? named) return exact ?? named;
  // m2, km², sqft, cuft
  let m = /^(.+?)([23]|²|³)$/.exec(word);
  if (m) {
    const base = lengthUnit(m[1]);
    if (base) return [single(base, m[2] === "2" || m[2] === "²" ? 2 : 3)];
  }
  m = /^(sq|cu)(.+)$/i.exec(word);
  if (m) {
    const base = lengthUnit(m[2]);
    if (base) return [single(base, m[1].toLowerCase() === "sq" ? 2 : 3)];
  }
  return undefined;
}

/** Exact-case symbol only (`MB`, `USD`): how a word written in capitals is read. */
export function lookupSymbol(word: string): Unit[] | undefined {
  return SYMBOLS.get(word);
}

/**
 * Longest unit phrase starting at `words[0]`, e.g. `nautical miles`, `square feet`, `fl oz`.
 * Returns the candidates and how many words were used.
 */
export function lookupUnitPhrase(words: string[]): { units: Unit[]; len: number } | undefined {
  const lower = words.map((w) => w.toLowerCase());
  for (let len = Math.min(maxPhrase, lower.length); len >= 2; len--) {
    const hit = NAMES.get(lower.slice(0, len).join(" "));
    if (hit) return { units: hit, len };
  }
  if (lower.length >= 2 && /^(square|sq|cubic|cu)$/.test(lower[0])) {
    const base = lengthUnit(words[1]);
    if (base) return { units: [single(base, lower[0].startsWith("s") ? 2 : 3)], len: 2 };
  }
  const one = lookupUnit(words[0]);
  return one ? { units: one, len: 1 } : undefined;
}

/** Register extra names for a unit (used by the currency table). */
export function registerUnit(
  unit: Unit,
  opts: { syms?: string[]; names?: string[]; front?: boolean },
) {
  for (const s of opts.syms ?? []) add(SYMBOLS, s, unit, opts.front);
  for (const n of expandNames(opts.names ?? [])) {
    add(NAMES, n.toLowerCase(), unit, opts.front);
    maxPhrase = Math.max(maxPhrase, n.split(" ").length);
  }
}

/** Every known unit word, for autocomplete. */
export function unitCatalog(): { word: string; unit: Unit }[] {
  const out: { word: string; unit: Unit }[] = [];
  for (const [word, units] of SYMBOLS) out.push({ word, unit: units[0] });
  for (const [word, units] of NAMES) if (!SYMBOLS.has(word)) out.push({ word, unit: units[0] });
  return out;
}

export const UNITS = { METER, INCH, PX, POINT, EM, REM, POUND, PINT };
export { single as unitOf };
export type { Def as UnitDefInternal };
