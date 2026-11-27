import { Decimal } from "decimal.js";
import { d, present, toBigInt, ZERO, type Dec } from "./decimal";
import { currencyAffix } from "./currency";
import { formatDatePart, formatIso, formatTimePart, toWall } from "./dates";
import { simpleUnit } from "./quantity";
import type { DateValue, EngineSettings, EvalEnv, NumValue, Unit, UnitDef, Value } from "./types";
import { TIME_LADDER } from "./units";

const SUPERSCRIPT: Record<string, string> = {
  "-": "⁻",
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
};
const sup = (n: number) => (n === 1 ? "" : [...String(n)].map((c) => SUPERSCRIPT[c]).join(""));

function partText(u: UnitDef, exp: number, plural: boolean): string {
  return (plural && u.plural ? u.plural : u.sym) + sup(exp);
}

/** How a unit is written: `km/h`, `m²`, `days`. */
export function unitText(unit: Unit | null, plural = true): string {
  if (!unit) return "a plain number";
  if (unit.label) return unit.label;
  const top = unit.parts.filter((p) => p.exp > 0);
  const bottom = unit.parts.filter((p) => p.exp < 0);
  const single = unit.parts.length === 1;
  const up = top.map((p) => partText(p.u, p.exp, plural && single && p.exp === 1)).join("·");
  if (bottom.length === 0) return up;
  if (top.length === 0) return unit.parts.map((p) => partText(p.u, p.exp, false)).join("·");
  return `${up}/${bottom.map((p) => partText(p.u, -p.exp, false)).join("·")}`;
}

// ── numbers ────────────────────────────────────────────────────────────────────────────────

interface DigitOptions {
  /** Fewest decimals to show (pads with zeros). */
  min?: number;
  /** Most decimals to show; `auto` is two, or three significant digits below 1. */
  max: number | "auto";
  /** Skip thousands separators. */
  plain?: boolean;
  /** Magnitude from which scientific notation takes over (default 1e21). */
  sciFrom?: string;
}

function roundingMode(settings: EngineSettings): Decimal.Rounding {
  return settings.rounding === "half-even" ? Decimal.ROUND_HALF_EVEN : Decimal.ROUND_HALF_UP;
}

/**
 * Decimals needed to show `sig` significant digits of a number below 1. (`x.e` is the base-10
 * exponent the decimal already carries: 0.0456 has e = -2.)
 */
function decimalsFor(x: Dec, sig: number): number {
  if (x.isZero()) return 0;
  return Math.min(Math.max(sig - 1 - x.e, 0), 20);
}

function group(digits: string, settings: EngineSettings, plain?: boolean): string {
  const neg = digits.startsWith("-");
  const [int, frac] = (neg ? digits.slice(1) : digits).split(".");
  const grouped =
    plain || !settings.thousandsSep
      ? int
      : int.replace(/\B(?=(\d{3})+(?!\d))/g, settings.thousandsSep);
  return (neg ? "-" : "") + grouped + (frac ? settings.decimalSep + frac : "");
}

function scientific(x: Dec, settings: EngineSettings, places: number): string {
  const exp = x.e;
  let mantissa = x.div(d(10).pow(exp)).toDecimalPlaces(places, roundingMode(settings));
  let e = exp;
  if (mantissa.abs().gte(10)) {
    mantissa = mantissa.div(10);
    e += 1;
  }
  return `${mantissa.toFixed().replace(".", settings.decimalSep)}e${e}`;
}

export function formatNumber(n: Dec, settings: EngineSettings, opts: DigitOptions): string {
  const x = present(n);
  if (x.isNaN()) return "undefined";
  if (!x.isFinite()) return x.isNegative() ? "-∞" : "∞";
  const abs = x.abs();
  if (!x.isZero() && (abs.gte(opts.sciFrom ?? "1e21") || abs.lt("1e-9"))) {
    return scientific(x, settings, opts.max === "auto" ? 4 : Math.max(opts.max, 2));
  }
  let max = opts.max === "auto" ? (abs.gte(1) || x.isZero() ? 2 : decimalsFor(x, 3)) : opts.max;
  if (opts.min !== undefined) max = Math.max(max, opts.min);
  const rounded = x.toDecimalPlaces(max, roundingMode(settings));
  let digits = rounded.isZero() ? "0" : rounded.toFixed();
  if (opts.min) {
    const have = digits.includes(".") ? digits.length - digits.indexOf(".") - 1 : 0;
    if (have < opts.min)
      digits = rounded.isZero() ? ZERO.toFixed(opts.min) : rounded.toFixed(opts.min);
  }
  return group(digits, settings, opts.plain);
}

function plainNumber(n: Dec, settings: EngineSettings): string {
  return formatNumber(n, settings, { max: settings.decimals });
}

/** Significant digits shown on hover: 20 for exact arithmetic, fewer for market data. */
const FULL_DIGITS = 20;
let fullDigits = FULL_DIGITS;

/** Up to 20 significant digits, for the hover that shows full precision. */
function fullNumber(n: Dec, settings: EngineSettings): string {
  const x = present(n);
  if (!x.isFinite() || x.isZero()) return formatNumber(x, settings, { max: 0 });
  // Beyond the trusted digits, write the whole mantissa in scientific notation.
  if (x.abs().gte("1e30") || x.abs().lt("1e-9")) return scientific(x, settings, 29);
  const intDigits = x.e + 1;
  // A shortened figure still keeps a few decimals, however large the amount.
  const floor = fullDigits < FULL_DIGITS ? 4 : 0;
  return formatNumber(x, settings, {
    max: Math.min(Math.max(fullDigits - intDigits, floor), 30),
    sciFrom: "1e30",
  });
}

function money(n: Dec, def: UnitDef, settings: EngineSettings, full: boolean): string {
  const x = present(n);
  let text: string;
  if (full) text = fullNumber(x.abs(), settings);
  else if (def.crypto) text = formatNumber(x.abs(), settings, { max: def.decimals ?? 8 });
  else {
    const places = def.decimals ?? 2;
    // Below a tenth of a unit, two fixed places would hide most of the value (¥1 is $0.0064).
    const small = !x.isZero() && x.abs().lt("0.1") && places > 0;
    text = formatNumber(x.abs(), settings, {
      min: places,
      max: small ? Math.max(places, decimalsFor(x, 2)) : places,
    });
  }
  const affix = currencyAffix(def.id, settings);
  const body = "prefix" in affix ? affix.prefix + text : `${text} ${affix.suffix}`;
  return x.isNegative() && !/^[0.,\s]*$/.test(text.replace(/\D/g, "") || "0") ? `-${body}` : body;
}

function radix(n: Dec, base: 2 | 8 | 16): string {
  const big = toBigInt(n);
  const prefix = { 2: "0b", 8: "0o", 16: "0x" }[base];
  const digits = (big < 0n ? -big : big).toString(base).toUpperCase();
  return `${big < 0n ? "-" : ""}${prefix}${digits}`;
}

/** `2 h 15 min`: split a duration across rungs of the time ladder. */
function timeParts(v: NumValue, settings: EngineSettings): string | undefined {
  const def = simpleUnit(v.unit);
  if (!def || !v.fmt?.timeParts) return undefined;
  const { from, to } = v.fmt.timeParts;
  let seconds = present(v.n.times(def.factor)).abs();
  const out: string[] = [];
  for (let rank = from; rank <= to; rank++) {
    const rung = TIME_LADDER[rank];
    const last = rank === to;
    const count = last
      ? seconds.div(rung.factor).toDecimalPlaces(2, roundingMode(settings))
      : seconds.div(rung.factor).floor();
    if (!last) seconds = seconds.minus(count.times(rung.factor));
    if (count.isZero() && !(last && out.length === 0)) continue;
    out.push(
      `${plainNumber(count, settings)} ${count.eq(1) || !rung.plural ? rung.sym : rung.plural}`,
    );
  }
  return (v.n.isNegative() && !v.n.isZero() ? "-" : "") + out.join(" ");
}

function quantity(v: NumValue, settings: EngineSettings, full: boolean): string {
  const unit = v.unit!;
  const digits = (n: Dec) => (full ? fullNumber(n, settings) : plainNumber(n, settings));
  const def = simpleUnit(unit);
  if (def?.kind === "currency") return money(v.n, def, settings, full);
  if (!full) {
    const parts = timeParts(v, settings);
    if (parts) return parts;
  }
  // Money per something: `$50.00/h`.
  const cash = unit.parts.find((p) => p.u.kind === "currency" && p.exp === 1);
  if (cash && unit.parts.every((p) => p === cash || p.exp < 0)) {
    const rest = unit.parts.filter((p) => p !== cash).map((p) => partText(p.u, -p.exp, false));
    return `${money(v.n, cash.u, settings, full)}/${rest.join("·")}`;
  }
  const one = present(v.n).abs().eq(1);
  const text = unitText(unit, !one);
  return def?.tight ? digits(v.n) + text : `${digits(v.n)} ${text}`;
}

function formatNum(v: NumValue, settings: EngineSettings, full: boolean): string {
  if (v.fmt?.base && !v.unit) return radix(v.n, v.fmt.base);
  if (v.fmt?.sci && !v.unit) {
    const x = present(v.n);
    return x.isZero() ? "0" : scientific(x, settings, full ? 15 : 4);
  }
  if (v.fmt?.plain && !v.unit) return formatNumber(v.n, settings, { max: 0, plain: true });
  if (v.unit) return quantity(v, settings, full);
  return full ? fullNumber(v.n, settings) : plainNumber(v.n, settings);
}

// ── dates ──────────────────────────────────────────────────────────────────────────────────

function formatDate(v: DateValue, env: EvalEnv): string {
  const zone = v.zone?.id ?? env.timeZone;
  const w = toWall(zone, v.t);
  const label = v.zone?.label ? ` ${v.zone.label}` : "";
  if (v.iso) return formatIso(w, v.show !== "date") + label;
  if (v.show === "date") return formatDatePart(w);
  const time = formatTimePart(w, env.settings.timeFormat);
  if (v.show === "datetime") return `${formatDatePart(w)}, ${time}${label}`;
  // A bare time names its weekday only when that differs from today's here.
  const today = toWall(env.timeZone, env.now);
  const sameDay = today.y === w.y && today.mo === w.mo && today.d === w.d;
  return sameDay ? time + label : `${formatDatePart(w, false).split(",")[0]} ${time}${label}`;
}

// ── entry points ───────────────────────────────────────────────────────────────────────────

export interface Formatted {
  text: string;
  /** Full precision, for hover. */
  full: string;
}

/**
 * `digits` limits the full-precision text. A value worked out from live prices is only as
 * exact as the quotes behind it, so twenty digits of it would be noise.
 */
export function formatValue(v: Value, env: EvalEnv, digits = FULL_DIGITS): Formatted {
  const s = env.settings;
  fullDigits = digits;
  try {
    switch (v.kind) {
      case "pct":
        return { text: `${plainNumber(v.n, s)}%`, full: `${fullNumber(v.n, s)}%` };
      case "date": {
        const zone = v.zone?.id ?? env.timeZone;
        const iso = `${formatIso(toWall(zone, v.t), true)} ${zone}`;
        return { text: formatDate(v, env), full: iso };
      }
      case "num":
        return { text: formatNum(v, s, false), full: formatNum(v, s, true) };
    }
  } finally {
    fullDigits = FULL_DIGITS;
  }
}
