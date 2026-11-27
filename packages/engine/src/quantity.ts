import { d, ONE, type Dec } from "./decimal";
import type { DimVec, EngineSettings, Unit, UnitDef, UnitPart } from "./types";
import { DIMS, isDimless, sameDim, UNITS } from "./units";

/** A line that is genuinely invalid; the message is shown on hover. */
export class CalcError extends Error {
  /** The failure is an unknown market symbol, not bad arithmetic. */
  notFound = false;
}

/** A line that cannot be computed until live prices arrive. */
export class Pending extends Error {
  constructor(readonly keys: string[]) {
    super("Waiting for live prices");
  }
}

export interface UnitCtx {
  settings: EngineSettings;
  /** Value of one unit of a currency in US dollars. May throw `Pending`. */
  currencyRate(def: UnitDef): Dec;
}

const INCH = d("0.0254");

/** A unit's size as a fraction: value × num ÷ den gives the SI base value. */
function ratioOf(u: UnitDef, ctx: UnitCtx): [Dec, Dec] {
  if (u.kind === "currency") return [ctx.currencyRate(u), ONE];
  if (u.kind === "css") {
    const ppi = d(ctx.settings.cssPpi);
    return u === UNITS.PX ? [INCH, ppi] : [INCH.times(ctx.settings.cssBasePx), ppi];
  }
  return [u.factor, u.div ?? ONE];
}

export function dimOf(unit: Unit | null): DimVec {
  const out = DIMS.map(() => 0);
  if (unit) for (const p of unit.parts) p.u.dim.forEach((x, i) => (out[i] += x * p.exp));
  return out;
}

export function compatible(a: Unit | null, b: Unit | null): boolean {
  return sameDim(dimOf(a), dimOf(b));
}

/** The single unit definition when `unit` is exactly one unit to the first power. */
export function simpleUnit(unit: Unit | null): UnitDef | undefined {
  return unit && unit.parts.length === 1 && unit.parts[0].exp === 1 ? unit.parts[0].u : undefined;
}

function sameUnit(a: Unit, b: Unit): boolean {
  return (
    a.parts.length === b.parts.length &&
    a.parts.every((p) => b.parts.some((q) => q.u === p.u && q.exp === p.exp))
  );
}

/**
 * Convert `n` from one unit to another of the same dimension. Units that appear on both sides
 * cancel without being looked up, so `USD → USD` never needs an exchange rate.
 * With `delta`, temperatures convert as differences (no offset).
 */
export function convert(n: Dec, from: Unit, to: Unit, ctx: UnitCtx, delta = false): Dec {
  if (from === to || sameUnit(from, to)) return n;
  const ft = simpleUnit(from);
  const tt = simpleUnit(to);
  if (!delta && ft?.kind === "temperature" && tt?.kind === "temperature") {
    const kelvin = n
      .plus(ft.offset ?? 0)
      .times(ft.factor)
      .div(ft.div ?? ONE);
    return kelvin
      .times(tt.div ?? ONE)
      .div(tt.factor)
      .minus(tt.offset ?? 0);
  }
  const net = new Map<UnitDef, number>();
  for (const p of from.parts) net.set(p.u, (net.get(p.u) ?? 0) + p.exp);
  for (const p of to.parts) net.set(p.u, (net.get(p.u) ?? 0) - p.exp);
  let num = ONE;
  let den = ONE;
  for (const [u, exp] of net) {
    if (exp === 0) continue;
    const [m, v] = ratioOf(u, ctx);
    const k = Math.abs(exp);
    if (exp > 0) {
      num = num.times(m.pow(k));
      den = den.times(v.pow(k));
    } else {
      num = num.times(v.pow(k));
      den = den.times(m.pow(k));
    }
  }
  return n.times(num).div(den);
}

/**
 * The unit of a product (`sign` 1) or quotient (`sign` -1), plus the factor the numeric result
 * must be scaled by. Units of the same kind merge into the left one: `60 km/h × 30 min` is km.
 */
export function combine(
  a: Unit | null,
  b: Unit | null,
  sign: 1 | -1,
  ctx: UnitCtx,
): { unit: Unit | null; scale: Dec } {
  if (!b) return { unit: a, scale: ONE };
  const parts: UnitPart[] = a ? a.parts.map((p) => ({ ...p })) : [];
  let num = ONE;
  let den = ONE;
  for (const bp of b.parts) {
    const exp = sign * bp.exp;
    let hit = parts.find((p) => p.u === bp.u);
    if (!hit) {
      hit = parts.find((p) => sameDim(p.u.dim, bp.u.dim));
      if (hit) {
        const [bm, bd] = ratioOf(bp.u, ctx);
        const [am, ad] = ratioOf(hit.u, ctx);
        const up = bm.times(ad);
        const down = bd.times(am);
        const k = Math.abs(exp);
        if (exp > 0) {
          num = num.times(up.pow(k));
          den = den.times(down.pow(k));
        } else {
          num = num.times(down.pow(k));
          den = den.times(up.pow(k));
        }
      }
    }
    if (hit) hit.exp += exp;
    else parts.push({ u: bp.u, exp });
  }
  const kept = parts.filter((p) => p.exp !== 0);
  let unit: Unit | null = kept.length ? { parts: kept } : null;
  let scale = num.div(den);
  // What is left may still be a pure number in disguise (`Hz × s`).
  if (unit && isDimless(dimOf(unit))) {
    let n = ONE;
    let v = ONE;
    for (const p of unit.parts) {
      const [m, dd] = ratioOf(p.u, ctx);
      const k = Math.abs(p.exp);
      if (p.exp > 0) {
        n = n.times(m.pow(k));
        v = v.times(dd.pow(k));
      } else {
        n = n.times(dd.pow(k));
        v = v.times(m.pow(k));
      }
    }
    scale = scale.times(n).div(v);
    unit = null;
  }
  const currencyPower = unit ? dimOf(unit)[DIMS.indexOf("C")] : 0;
  if (Math.abs(currencyPower) > 1) throw new CalcError("Two amounts of money can't be multiplied");
  return { unit, scale };
}

/** Raise a unit to a power; every resulting exponent must be a whole number. */
export function powUnit(unit: Unit, exp: number): Unit | null {
  const parts = unit.parts.map((p) => {
    const e = p.exp * exp;
    if (Math.abs(e - Math.round(e)) > 1e-9) {
      throw new CalcError(`Can't raise ${p.u.sym} to the power ${exp}`);
    }
    return { u: p.u, exp: Math.round(e) };
  });
  const kept = parts.filter((p) => p.exp !== 0);
  return kept.length ? { parts: kept } : null;
}
