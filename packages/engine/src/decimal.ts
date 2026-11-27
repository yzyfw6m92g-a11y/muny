import { Decimal } from "decimal.js";

/**
 * All arithmetic is decimal, never binary floating point, so `0.1 + 0.2` is exactly `0.3`.
 * Calculations carry 40 significant digits; results are presented from the first 30, which
 * absorbs the last-digit noise of irrational intermediates (`sqrt(2)^2`, `sin(30°)`).
 */
export const D = Decimal.clone({
  precision: 40,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -9e15,
  toExpPos: 9e15,
});

export type Dec = Decimal;
export type DecInput = Decimal.Value;

export const d = (x: DecInput): Dec => new D(x);

export const ZERO = d(0);
export const ONE = d(1);
export const TWO = d(2);
export const TEN = d(10);
export const HUNDRED = d(100);

export const PI = d("3.14159265358979323846264338327950288419716939937510");
export const E = d("2.71828182845904523536028747135266249775724709369995");
export const PHI = d("1.61803398874989484820458683436563811772030917980576");

/** Digits a result is trusted to. */
export const PRESENT_DIGITS = 30;
const TINY = d("1e-30");

/** Round away accumulated noise beyond the trusted digits. */
export function present(x: Dec): Dec {
  if (!x.isFinite()) return x;
  if (x.isZero()) return ZERO;
  return x.toSignificantDigits(PRESENT_DIGITS);
}

/** After a transcendental function: values indistinguishable from zero become zero. */
export function snapTiny(x: Dec): Dec {
  if (x.isFinite() && x.abs().lt(TINY)) return ZERO;
  return x;
}

/** Sum that treats catastrophic cancellation as an exact zero. */
export function addSnap(a: Dec, b: Dec): Dec {
  const r = a.plus(b);
  if (r.isZero() || !r.isFinite()) return r;
  const scale = D.max(a.abs(), b.abs());
  return r.abs().lt(scale.times(TINY)) ? ZERO : r;
}

export function isInt(x: Dec): boolean {
  return present(x).isInteger();
}

export function toBigInt(x: Dec): bigint {
  return BigInt(present(x).toFixed(0));
}

export function fromBigInt(x: bigint): Dec {
  return d(x.toString());
}
