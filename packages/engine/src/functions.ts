import {
  d,
  D,
  fromBigInt,
  HUNDRED,
  isInt,
  ONE,
  PI,
  present,
  snapTiny,
  toBigInt,
  TWO,
  ZERO,
  type Dec,
} from "./decimal";
import { asUnit, currencyUnit } from "./currency";
import { num, powDec, type Evaluator } from "./eval";
import { unitText } from "./format";
import { CalcError, convert, powUnit, simpleUnit } from "./quantity";
import type { NumValue, Unit, Value } from "./types";
import { DEGREE, MONTH, RADIAN, unitOf, YEAR } from "./units";

type Fn = (ev: Evaluator, args: Value[], name: string) => Value;

const need = (v: Value, name: string): NumValue => {
  if (v.kind === "date") throw new CalcError(`${name}() needs a number, not a date`);
  if (v.kind === "pct") return { kind: "num", n: v.n.div(HUNDRED), unit: null };
  return v;
};

/** A unit-less number (percentages count as fractions). */
const plain = (v: Value, name: string): Dec => {
  const x = need(v, name);
  if (x.unit) throw new CalcError(`${name}() needs a plain number, not ${unitText(x.unit)}`);
  return x.n;
};

const finite = (x: Dec, name: string): Dec => {
  if (!x.isFinite()) throw new CalcError(`${name}() has no value there`);
  return snapTiny(x);
};

// ── trigonometry ───────────────────────────────────────────────────────────────────────────

/** The argument of a trig function in radians: an angle converts, a bare number follows settings. */
function radians(ev: Evaluator, v: Value, name: string): Dec {
  const x = need(v, name);
  if (!x.unit) return ev.host.env.settings.angleUnit === "deg" ? x.n.times(PI).div(180) : x.n;
  if (simpleUnit(x.unit)?.kind !== "angle") {
    throw new CalcError(`${name}() needs an angle, not ${unitText(x.unit)}`);
  }
  return convert(x.n, x.unit, unitOf(RADIAN), ev.units);
}

/** An inverse trig result: radians as a plain number, or degrees when that is the setting. */
function angle(ev: Evaluator, rad: Dec): Value {
  if (ev.host.env.settings.angleUnit === "deg")
    return num(snapTiny(rad.times(180).div(PI)), unitOf(DEGREE));
  return num(snapTiny(rad));
}

const trig =
  (f: (x: Dec) => Dec, reciprocal = false): Fn =>
  (ev, [v], name) => {
    const x = radians(ev, v, name);
    // tan, sec and friends blow up where cosine or sine vanish.
    if (name === "tan" || name === "sec") {
      if (snapTiny(D.cos(x)).isZero()) throw new CalcError(`${name}() is undefined at that angle`);
    }
    if (name === "cot" || name === "csc") {
      if (snapTiny(D.sin(x)).isZero()) throw new CalcError(`${name}() is undefined at that angle`);
    }
    const y = snapTiny(f(x));
    return num(reciprocal ? ONE.div(y) : y);
  };

const inverse =
  (f: (x: Dec) => Dec, domain?: (x: Dec) => boolean): Fn =>
  (ev, [v], name) => {
    const x = plain(v, name);
    if (domain && !domain(x)) throw new CalcError(`${name}() has no value for that number`);
    return angle(ev, f(x));
  };

const within1 = (x: Dec) => x.abs().lte(1);

// ── numbers ────────────────────────────────────────────────────────────────────────────────

/** Apply a number → number function, keeping the unit (`round(3.7 km)` is `4 km`). */
const keepUnit =
  (f: (x: Dec) => Dec): Fn =>
  (_ev, [v], name) => {
    if (v.kind === "date") throw new CalcError(`${name}() needs a number, not a date`);
    return { ...v, n: f(v.n) };
  };

const wholeNumber = (v: Value, name: string): bigint => {
  const x = plain(v, name);
  if (!isInt(x)) throw new CalcError(`${name}() needs whole numbers`);
  return toBigInt(x);
};

function factorial(n: bigint, name: string): Dec {
  if (n < 0n) throw new CalcError(`${name} needs a whole number that isn't negative`);
  if (n > 5000n) throw new CalcError(`${name} is limited to 5000`);
  let r = ONE;
  for (let i = 2; i <= Number(n); i++) r = r.times(i);
  return r;
}

function binomial(n: bigint, r: bigint, ordered: boolean): Dec {
  if (n < 0n || r < 0n) throw new CalcError("Counting needs whole numbers that aren't negative");
  if (r > n) return ZERO;
  if (n > 100000n) throw new CalcError("That is too many to count");
  let out = 1n;
  if (ordered) for (let i = 0n; i < r; i++) out *= n - i;
  else {
    const k = r > n - r ? n - r : r;
    for (let i = 1n; i <= k; i++) out = (out * (n - k + i)) / i;
  }
  return fromBigInt(out);
}

const gcd2 = (a: bigint, b: bigint): bigint => {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a;
};

/** Fold values with the evaluator's own arithmetic, so units convert as they would with `+`. */
function total(ev: Evaluator, args: Value[]): Value {
  return args.reduce((acc, v) => ev.add(acc, v, 1));
}

/** Order quantities by size (converted to the first one's unit) and return the chosen original. */
function extreme(ev: Evaluator, args: Value[], name: string, pick: 1 | -1): Value {
  const first = need(args[0], name);
  let best = args[0];
  let bestN = first.n;
  for (const v of args.slice(1)) {
    const x = need(v, name);
    let n = x.n;
    if (first.unit && x.unit) {
      const pair = ev.reconcile(first, x);
      if (!pair)
        throw new CalcError(`Can't compare ${unitText(first.unit)} and ${unitText(x.unit)}`);
      n = convert(x.n, pair[1], pair[0], ev.units);
    }
    if (n.cmp(bestN) === pick) {
      best = v;
      bestN = n;
    }
  }
  return best;
}

// ── finance ────────────────────────────────────────────────────────────────────────────────

/** An annual rate as a fraction: `6.5%`, `0.065`, and a bare `6.5` all mean 6.5 %. */
function rate(v: Value, name: string): Dec {
  if (v.kind === "pct") return v.n.div(HUNDRED);
  const x = plain(v, name);
  return x.abs().gte(1) ? x.div(HUNDRED) : x;
}

/** A term in years: a duration converts, a bare number already is years. */
function years(ev: Evaluator, v: Value, name: string): Dec {
  const x = need(v, name);
  if (!x.unit) return x.n;
  const unit = simpleUnit(x.unit);
  if (unit?.kind !== "time") throw new CalcError(`${name}() needs a term such as “30 years”`);
  if (unit === YEAR) return x.n;
  if (unit === MONTH) return x.n.div(12);
  return convert(x.n, x.unit, unitOf(YEAR), ev.units);
}

/** Money results keep the currency of the amount; a bare amount uses the default currency. */
function moneyLike(ev: Evaluator, amount: NumValue, n: Dec): Value {
  if (amount.unit) return num(n, amount.unit);
  const cur = currencyUnit(ev.host.env.settings.defaultCurrency);
  return num(n, cur ? asUnit(cur) : null);
}

function amount(v: Value, name: string): NumValue {
  const x = need(v, name);
  if (x.unit && simpleUnit(x.unit)?.kind !== "currency") {
    throw new CalcError(`${name}() needs an amount of money, not ${unitText(x.unit)}`);
  }
  return x;
}

// ── table ──────────────────────────────────────────────────────────────────────────────────

const table: Record<string, Fn> = {
  sin: trig((x) => D.sin(x)),
  cos: trig((x) => D.cos(x)),
  tan: trig((x) => D.tan(x)),
  sec: trig((x) => D.cos(x), true),
  csc: trig((x) => D.sin(x), true),
  cot: trig((x) => D.tan(x), true),
  asin: inverse((x) => D.asin(x), within1),
  acos: inverse((x) => D.acos(x), within1),
  atan: inverse((x) => D.atan(x)),
  sinh: (_ev, [v], name) => num(finite(D.sinh(plain(v, name)), name)),
  cosh: (_ev, [v], name) => num(finite(D.cosh(plain(v, name)), name)),
  tanh: (_ev, [v], name) => num(finite(D.tanh(plain(v, name)), name)),
  asinh: (_ev, [v], name) => num(finite(D.asinh(plain(v, name)), name)),
  acosh: (_ev, [v], name) => {
    const x = plain(v, name);
    if (x.lt(1)) throw new CalcError("acosh() needs a number of at least 1");
    return num(finite(D.acosh(x), name));
  },
  atanh: (_ev, [v], name) => {
    const x = plain(v, name);
    if (x.abs().gte(1)) throw new CalcError("atanh() needs a number between -1 and 1");
    return num(finite(D.atanh(x), name));
  },
  atan2: (ev, [y, x], name) => angle(ev, D.atan2(plain(y, name), plain(x, name))),

  ln: (_ev, [v], name) => {
    const x = plain(v, name);
    if (x.lte(0)) throw new CalcError("ln() needs a positive number");
    return num(snapTiny(D.ln(x)));
  },
  log: (_ev, [v, base], name) => {
    const x = plain(v, name);
    if (x.lte(0)) throw new CalcError("log() needs a positive number");
    if (!base) return num(snapTiny(D.log10(x)));
    const b = plain(base, name);
    if (b.lte(0) || b.eq(1)) throw new CalcError("log() needs a base that is positive and not 1");
    return num(snapTiny(D.ln(x).div(D.ln(b))));
  },
  log2: (_ev, [v], name) => {
    const x = plain(v, name);
    if (x.lte(0)) throw new CalcError("log2() needs a positive number");
    return num(snapTiny(D.log2(x)));
  },
  log10: (_ev, [v], name) => {
    const x = plain(v, name);
    if (x.lte(0)) throw new CalcError("log10() needs a positive number");
    return num(snapTiny(D.log10(x)));
  },
  exp: (_ev, [v], name) => num(finite(D.exp(plain(v, name)), name)),

  sqrt: (_ev, [v], name) => root(need(v, name), TWO, name),
  cbrt: (_ev, [v], name) => root(need(v, name), d(3), name),
  root: (_ev, [v, n], name) => root(need(v, name), plain(n, name), name),
  pow: (ev, [a, b]) => ev.pow(a, b),
  mod: (ev, [a, b]) => ev.mod(a, b),
  hypot: (ev, args, name) => {
    const squares = args.map((v) => ev.pow(v, num(TWO)));
    return root(need(total(ev, squares), name), TWO, name);
  },

  abs: keepUnit((x) => x.abs()),
  floor: keepUnit((x) => present(x).floor()),
  ceil: keepUnit((x) => present(x).ceil()),
  trunc: keepUnit((x) => present(x).trunc()),
  sign: (_ev, [v], name) => num(d(plain(v, name).cmp(0))),
  round: (ev, [v, places], name) => {
    if (v.kind === "date") throw new CalcError("round() needs a number, not a date");
    const dp = places ? plain(places, name) : ZERO;
    if (!isInt(dp) || dp.abs().gt(30))
      throw new CalcError("round() needs a whole number of places");
    const mode =
      ev.host.env.settings.rounding === "half-even" ? D.ROUND_HALF_EVEN : D.ROUND_HALF_UP;
    const k = dp.toNumber();
    // Negative places round to tens, hundreds, …
    const rounded =
      k >= 0
        ? present(v.n).toDecimalPlaces(k, mode)
        : present(v.n).div(d(10).pow(-k)).toDecimalPlaces(0, mode).times(d(10).pow(-k));
    return { ...v, n: rounded };
  },

  fact: (_ev, [v], name) =>
    num(factorial(wholeNumber(v, "Factorial"), name === "fact" ? "Factorial" : name)),
  factorial: (_ev, [v]) => num(factorial(wholeNumber(v, "Factorial"), "Factorial")),
  ncr: (_ev, [n, r], name) => num(binomial(wholeNumber(n, name), wholeNumber(r, name), false)),
  npr: (_ev, [n, r], name) => num(binomial(wholeNumber(n, name), wholeNumber(r, name), true)),
  gcd: (_ev, args, name) => num(fromBigInt(args.map((v) => wholeNumber(v, name)).reduce(gcd2))),
  lcm: (_ev, args, name) =>
    num(
      fromBigInt(
        args
          .map((v) => wholeNumber(v, name))
          .reduce((a, b) => {
            if (a === 0n || b === 0n) return 0n;
            const product = a * b;
            return (product < 0n ? -product : product) / gcd2(a, b);
          }),
      ),
    ),

  min: (ev, args, name) => extreme(ev, args, name, -1),
  max: (ev, args, name) => extreme(ev, args, name, 1),
  sum: (ev, args) => total(ev, args),
  avg: (ev, args) => ev.div(total(ev, args), num(d(args.length))),
  median: (ev, args, name) => {
    const sorted: Value[] = [];
    const rest = [...args];
    while (rest.length) {
      const lowest = extreme(ev, rest, name, -1);
      sorted.push(lowest);
      rest.splice(rest.indexOf(lowest), 1);
    }
    const mid = sorted.length >> 1;
    if (sorted.length % 2) return sorted[mid];
    return ev.div(ev.add(sorted[mid - 1], sorted[mid], 1), num(TWO));
  },

  /** pmt(principal, annual rate, term): the level monthly payment on a loan. */
  pmt: (ev, [principal, annual, term], name) => {
    const p = amount(principal, name);
    const months = years(ev, term, name).times(12);
    if (months.lte(0)) throw new CalcError("pmt() needs a term longer than zero");
    const i = rate(annual, name).div(12);
    const payment = i.isZero()
      ? p.n.div(months)
      : p.n.times(i).div(ONE.minus(powDec(ONE.plus(i), months.neg())));
    return moneyLike(ev, p, payment);
  },
  /** compound(principal, annual rate, term[, times per year]): what the principal grows to. */
  compound: (ev, [principal, annual, term, times], name) => {
    const p = amount(principal, name);
    const n = times ? plain(times, name) : ONE;
    if (n.lte(0)) throw new CalcError("compound() needs a positive number of periods per year");
    const growth = powDec(ONE.plus(rate(annual, name).div(n)), n.times(years(ev, term, name)));
    return moneyLike(ev, p, p.n.times(growth));
  },
  /** fv(present value, annual rate, term[, monthly contribution]). */
  fv: (ev, [present_, annual, term, contribution], name) => {
    const p = amount(present_, name);
    const r = rate(annual, name);
    const t = years(ev, term, name);
    if (!contribution) return moneyLike(ev, p, p.n.times(powDec(ONE.plus(r), t)));
    // With deposits, interest compounds monthly alongside them.
    const c = amount(contribution, name);
    const i = r.div(12);
    const growth = powDec(ONE.plus(i), t.times(12));
    const deposits = i.isZero() ? c.n.times(t.times(12)) : c.n.times(growth.minus(1)).div(i);
    return moneyLike(ev, p.unit ? p : c, p.n.times(growth).plus(deposits));
  },
  /** pv(future value, annual rate, term): what a future amount is worth today. */
  pv: (ev, [future, annual, term], name) => {
    const f = amount(future, name);
    return moneyLike(ev, f, f.n.div(powDec(ONE.plus(rate(annual, name)), years(ev, term, name))));
  },
};

Object.assign(table, {
  arcsin: table.asin,
  arccos: table.acos,
  arctan: table.atan,
  choose: table.ncr,
  comb: table.ncr,
  perm: table.npr,
  mean: table.avg,
  average: table.avg,
});

/** Roots keep units when they divide evenly: `sqrt(16 m²)` is `4 m`. */
function root(x: NumValue, n: Dec, name: string): Value {
  if (n.isZero()) throw new CalcError(`${name}() needs a root other than zero`);
  const odd = isInt(n) && !present(n).mod(2).isZero();
  if (x.n.isNegative() && !odd) throw new CalcError("That has no real value");
  const magnitude = n.eq(2)
    ? x.n.abs().sqrt()
    : n.eq(3)
      ? x.n.abs().cbrt()
      : D.pow(x.n.abs(), ONE.div(n));
  const value = x.n.isNegative() ? magnitude.neg() : magnitude;
  let unit: Unit | null = null;
  if (x.unit) unit = powUnit(x.unit, 1 / n.toNumber());
  return num(value, unit);
}

export function callBuiltin(ev: Evaluator, name: string, args: Value[]): Value {
  const fn = table[name];
  if (!fn) throw new CalcError(`Unknown function “${name}”`);
  return fn(ev, args, name);
}

export const BUILTIN_NAMES = Object.keys(table);
