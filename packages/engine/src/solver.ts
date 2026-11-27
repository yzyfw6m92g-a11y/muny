import type { Node, Stmt } from "./ast";
import { d, D, HUNDRED, ONE, present, ZERO, type Dec } from "./decimal";
import { num, type EvalHost, type Evaluator } from "./eval";
import { formatNumber } from "./format";
import { CalcError, Pending } from "./quantity";
import type { EngineSettings } from "./types";

// `solve <equation>`: exact answers where they exist, approximations marked with ≈.
//
//   one unknown   polynomial → closed form (degree ≤ 2) or all real roots (higher degrees);
//                 anything else → numeric root finding
//   several       consecutive `solve` lines that share unknowns form a linear system

export interface SolveLine {
  stmt: Extract<Stmt, { s: "solve" }>;
  /** The line being evaluated; the others are its neighbours in a possible system. */
  self: boolean;
}

export interface Solved {
  text?: string;
  full?: string;
  approx?: boolean;
  /** Shown instead of a result on the earlier lines of a system. */
  note?: string;
}

type Equation = { l: Node; r: Node };
type Poly = Dec[];

// ── walking the syntax tree ────────────────────────────────────────────────────────────────

function children(n: Node): Node[] {
  switch (n.k) {
    case "unit":
    case "pct":
    case "neg":
    case "bitnot":
    case "fact":
    case "conv":
      return n.e ? [n.e] : [];
    case "bin":
    case "adj":
    case "ratio":
      return [n.a, n.b];
    case "call":
      return n.args;
    case "at":
      return [n.date, n.time];
    case "span":
      return n.b ? [n.a, n.b] : [n.a];
    case "shift":
      return n.base ? [n.amount, n.base] : [n.amount];
    default:
      return [];
  }
}

function namesIn(n: Node, out: string[] = []): string[] {
  if (n.k === "name" && !out.includes(n.name)) out.push(n.name);
  for (const child of children(n)) namesIn(child, out);
  return out;
}

const mentions = (n: Node, names: Set<string>): boolean =>
  (n.k === "name" && names.has(n.name)) || children(n).some((c) => mentions(c, names));

// ── choosing the unknowns ──────────────────────────────────────────────────────────────────

/**
 * The unknowns of a line: names after `for`, otherwise every name the sheet does not define.
 * When all names are defined (`x = 12` earlier, then `solve 2x + 3 = 11`), the conventional
 * `x`, `y`, `z` — or failing that the first single letter — is solved for anyway.
 */
function unknownsOf(stmt: SolveLine["stmt"], host: EvalHost): string[] {
  const names: string[] = [];
  for (const eq of stmt.eqs) {
    namesIn(eq.l, names);
    namesIn(eq.r, names);
  }
  if (stmt.forVars.length) {
    for (const v of stmt.forVars) {
      if (!names.includes(v)) throw new CalcError(`There is no “${v}” in that equation`);
    }
    return [...stmt.forVars];
  }
  const free = names.filter((name) => host.lookup(name) === undefined);
  if (free.length) return free;
  const conventional =
    ["x", "y", "z"].find((v) => names.includes(v)) ?? names.find((v) => /^\p{L}$/u.test(v));
  if (!conventional) throw new CalcError("There is nothing to solve for");
  return [conventional];
}

// ── presenting numbers ─────────────────────────────────────────────────────────────────────

interface Shown {
  text: string;
  full: string;
  exact: boolean;
}

/** p/q closest to x with a small denominator, by continued fractions. */
function fraction(x: Dec, maxDen = 1000): [Dec, Dec] | undefined {
  let [h0, h1, k0, k1] = [ZERO, ONE, ONE, ZERO];
  let rest = x.abs();
  for (let i = 0; i < 40; i++) {
    const a = rest.floor();
    [h0, h1] = [h1, a.times(h1).plus(h0)];
    [k0, k1] = [k1, a.times(k1).plus(k0)];
    if (k1.gt(maxDen)) return undefined;
    if (h1.div(k1).minus(x.abs()).abs().lt("1e-28")) return [x.isNegative() ? h1.neg() : h1, k1];
    const frac = rest.minus(a);
    if (frac.abs().lt("1e-30")) return undefined;
    rest = ONE.div(frac);
  }
  return undefined;
}

/** Write a solution: an exact decimal, a simple fraction, or a marked approximation. */
function show(x: Dec, settings: EngineSettings, forceApprox = false): Shown {
  const r = present(x);
  const full = formatNumber(r, settings, { max: 20 });
  if (!forceApprox) {
    // Within rounding noise of a short decimal: that decimal is the answer.
    const short = r.toDecimalPlaces(12);
    if (r.minus(short).abs().lte(D.max(ONE, r.abs()).times("1e-24"))) {
      const text = formatNumber(short, settings, { max: 12 });
      return { text, full: text, exact: true };
    }
    const f = fraction(r);
    if (f && !f[1].eq(1)) {
      const text = `${formatNumber(f[0], settings, { max: 0 })}/${formatNumber(f[1], settings, { max: 0 })}`;
      return { text, full: `${text} = ${full}`, exact: true };
    }
  }
  const places =
    r.abs().gte(1) || r.isZero() ? 4 : Math.min(3 - r.abs().log(10).floor().toNumber(), 20);
  return { text: formatNumber(r, settings, { max: places }), full, exact: false };
}

function listRoots(name: string, roots: Shown[], more = false): Solved {
  const text =
    roots.map((r) => `${name} ${r.exact ? "=" : "≈"} ${r.text}`).join(", ") + (more ? ", …" : "");
  const full = roots.map((r) => `${name} ${r.exact ? "=" : "≈"} ${r.full}`).join(", ");
  return { text, full, approx: roots.some((r) => !r.exact) };
}

// ── polynomials ────────────────────────────────────────────────────────────────────────────

const trim = (p: Poly): Poly => {
  let n = p.length;
  while (n > 1 && present(p[n - 1]).isZero()) n--;
  return p.slice(0, n);
};
const padd = (a: Poly, b: Poly, sign = 1): Poly =>
  trim(
    Array.from({ length: Math.max(a.length, b.length) }, (_, i) =>
      (a[i] ?? ZERO).plus((b[i] ?? ZERO).times(sign)),
    ),
  );
const pmul = (a: Poly, b: Poly): Poly => {
  const out: Poly = Array.from({ length: a.length + b.length - 1 }, () => ZERO);
  a.forEach((x, i) => b.forEach((y, j) => (out[i + j] = out[i + j].plus(x.times(y)))));
  return trim(out);
};
const pscale = (a: Poly, k: Dec): Poly => trim(a.map((x) => x.times(k)));
const peval = (p: Poly, x: Dec): Dec => p.reduceRight((acc, c) => acc.times(x).plus(c), ZERO);
const derivative = (p: Poly): Poly =>
  p.length > 1 ? p.slice(1).map((c, i) => c.times(i + 1)) : [ZERO];

const MAX_DEGREE = 24;

/**
 * Express a node as a polynomial in the names bound in `env`, or return null when it is not
 * one. Everything else must evaluate to a plain number.
 */
function toPoly(n: Node, env: Map<string, Poly>, ev: Evaluator, depth = 0): Poly | null {
  const constant = (): Poly | null => {
    if (mentions(n, new Set(env.keys()))) return null;
    const v = ev.eval(n);
    if (v.kind === "pct") return [v.n.div(HUNDRED)];
    return v.kind === "num" && !v.unit ? [v.n] : null;
  };
  switch (n.k) {
    case "num":
      return [n.v];
    case "name":
      return env.get(n.name) ?? constant();
    case "neg": {
      const p = toPoly(n.e, env, ev, depth);
      return p && pscale(p, d(-1));
    }
    case "adj":
    case "bin": {
      const op = n.k === "adj" ? "*" : n.op;
      if (!["+", "-", "*", "/", "^"].includes(op)) return constant();
      const a = toPoly(n.a, env, ev, depth);
      if (!a) return null;
      if (op === "^") {
        const e = toPoly(n.b, env, ev, depth);
        if (!e || e.length !== 1) return null;
        const power = present(e[0]);
        if (a.length === 1) return constant();
        if (!power.isInteger() || power.isNegative() || power.gt(MAX_DEGREE)) return null;
        let out: Poly = [ONE];
        for (let i = 0; i < power.toNumber(); i++) out = pmul(out, a);
        return out.length - 1 > MAX_DEGREE ? null : out;
      }
      // `x + 10%` grows x by a tenth.
      if ((op === "+" || op === "-") && n.b.k === "pct" && a.length > 1) {
        const pct = toPoly(n.b.e, env, ev, depth);
        if (!pct || pct.length !== 1) return null;
        return pscale(a, ONE.plus(pct[0].div(HUNDRED).times(op === "+" ? 1 : -1)));
      }
      const b = toPoly(n.b, env, ev, depth);
      if (!b) return null;
      if (op === "+") return padd(a, b);
      if (op === "-") return padd(a, b, -1);
      if (op === "*") return a.length + b.length - 2 > MAX_DEGREE ? null : pmul(a, b);
      if (b.length !== 1) return null;
      if (present(b[0]).isZero()) throw new CalcError("Division by zero");
      return a.map((c) => c.div(b[0]));
    }
    case "call": {
      // A user-defined function is expanded, so `solve f(x) = 39` works for polynomial `f`.
      if (!n.user || depth > 8) return constant();
      const entry = ev.host.lookup(n.fn);
      if (entry?.kind !== "fn" || entry.fn.params.length !== n.args.length) return constant();
      const inner = new Map<string, Poly>();
      for (let i = 0; i < n.args.length; i++) {
        const arg = toPoly(n.args[i], env, ev, depth);
        if (!arg) return null;
        inner.set(entry.fn.params[i], arg);
      }
      return toPoly(entry.fn.body, inner, ev, depth + 1);
    }
    default:
      return constant();
  }
}

/** All complex roots by the Durand–Kerner iteration, in double precision. */
function roughRoots(p: Poly): { re: number; im: number }[] {
  const n = p.length - 1;
  const lead = p[n];
  const c = p.map((x) => x.div(lead).toNumber());
  let roots = Array.from({ length: n }, (_, k) => {
    const angle = (2 * Math.PI * k) / n + 0.4;
    const radius = 1 + Math.max(...c.slice(0, n).map(Math.abs));
    return {
      re: Math.min(radius, 1e6) * Math.cos(angle) * 0.9,
      im: Math.min(radius, 1e6) * Math.sin(angle) * 0.9,
    };
  });
  for (let iter = 0; iter < 600; iter++) {
    let moved = 0;
    roots = roots.map((z, i) => {
      // p(z) by Horner's rule, in complex arithmetic
      let [pr, pi] = [1, 0];
      for (let k = n - 1; k >= 0; k--)
        [pr, pi] = [pr * z.re - pi * z.im + c[k], pr * z.im + pi * z.re];
      let [qr, qi] = [1, 0];
      roots.forEach((w, j) => {
        if (j === i) return;
        [qr, qi] = [
          qr * (z.re - w.re) - qi * (z.im - w.im),
          qr * (z.im - w.im) + qi * (z.re - w.re),
        ];
      });
      const den = qr * qr + qi * qi || 1e-300;
      const dr = (pr * qr + pi * qi) / den;
      const di = (pi * qr - pr * qi) / den;
      moved = Math.max(moved, Math.abs(dr) + Math.abs(di));
      return { re: z.re - dr, im: z.im - di };
    });
    if (moved < 1e-15) break;
  }
  return roots;
}

/** Newton's method in full precision, from a rough starting point. */
function polish(f: (x: Dec) => Dec, df: (x: Dec) => Dec, start: Dec): Dec {
  let x = start;
  for (let i = 0; i < 60; i++) {
    const slope = df(x);
    if (slope.isZero()) break;
    const step = f(x).div(slope);
    x = x.minus(step);
    if (step.abs().lte(x.abs().times("1e-36").plus("1e-38"))) break;
  }
  return x;
}

function solvePolynomial(p: Poly, name: string, settings: EngineSettings): Solved {
  p = trim(p);
  const degree = p.length - 1;
  if (degree === 0) {
    return { text: present(p[0]).isZero() ? `true for every ${name}` : "no solution" };
  }
  const exactAt = (x: Dec) => peval(p, x).isZero();
  let roots: Dec[];
  if (degree === 1) roots = [p[0].neg().div(p[1])];
  else if (degree === 2) {
    const [c, b, a] = p;
    const disc = present(b.times(b).minus(a.times(c).times(4)));
    if (disc.isNegative()) return { text: "no real solution" };
    const root = disc.sqrt();
    roots = disc.isZero()
      ? [b.neg().div(a.times(2))]
      : [b.neg().minus(root).div(a.times(2)), b.neg().plus(root).div(a.times(2))];
  } else {
    const dp = derivative(p);
    const scale = p.reduce((m, c) => D.max(m, c.abs()), ZERO);
    roots = [];
    for (const z of roughRoots(p)) {
      if (!Number.isFinite(z.re) || Math.abs(z.im) > 1e-6 * Math.max(1, Math.abs(z.re))) continue;
      const x = polish(
        (v) => peval(p, v),
        (v) => peval(dp, v),
        d(z.re),
      );
      // Keep it only if it really is a root, and not one already found (a repeated root).
      if (
        peval(p, x)
          .abs()
          .gt(scale.times("1e-20").times(D.max(ONE, x.abs()).pow(degree)))
      )
        continue;
      if (roots.some((r) => r.minus(x).abs().lte(D.max(ONE, x.abs()).times("1e-12")))) continue;
      roots.push(x);
    }
    if (roots.length === 0) return { text: "no real solution" };
  }
  roots.sort((a, b) => a.cmp(b));
  const shown = roots.map((x) => {
    const s = show(x, settings);
    if (!s.exact) return s;
    // "Exact" has to be earned: the rounded value must satisfy the equation exactly, or be a
    // fraction that the full-precision root matches to 28 digits.
    const r = present(x);
    const decimal = r.toDecimalPlaces(12).eq(r);
    return decimal && !exactAt(r.toDecimalPlaces(12)) && degree > 1 ? show(x, settings, true) : s;
  });
  return listRoots(name, shown);
}

// ── numeric root finding ───────────────────────────────────────────────────────────────────

/** How many roots of a periodic equation are listed (those nearest zero). */
const SHOWN_ROOTS = 6;
/** Digits carried while scanning: high-precision trig is slow, and a scan only needs signs. */
const SCAN_PRECISION = 16;
const FULL_PRECISION = D.precision;

function withPrecision<T>(precision: number, run: () => T): T {
  D.set({ precision });
  try {
    return run();
  } finally {
    D.set({ precision: FULL_PRECISION });
  }
}

function solveNumerically(
  f: (x: Dec) => Dec | undefined,
  name: string,
  settings: EngineSettings,
): Solved {
  // Sample densely near zero and geometrically further out.
  const points: Dec[] = [];
  for (let i = -60; i <= 60; i++) points.push(d(i).div(5).plus("0.0137"));
  for (let e = 1; e <= 28; e++) {
    const x = d(12).times(d(1.5).pow(e));
    points.push(x, x.neg());
  }
  points.sort((a, b) => a.cmp(b));

  // Phase 1, at low precision: find where the sign changes, and narrow each such interval.
  // An interval where |f| grows as it narrows holds a pole (tan near 90°), not a root.
  const brackets = withPrecision(SCAN_PRECISION, () => {
    const samples = points.map((x) => ({ x, y: f(x) }));
    const found: { lo: Dec; hi: Dec; touch?: boolean }[] = [];
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1];
      const b = samples[i];
      if (!a.y || !b.y) continue;
      if (a.y.isZero()) found.push({ lo: a.x, hi: a.x });
      else if (!b.y.isZero() && a.y.isNegative() !== b.y.isNegative())
        found.push({ lo: a.x, hi: b.x });
      // A root the curve only touches (cos(x) = 1) shows as a dip towards zero instead.
      const c = samples[i + 1];
      if (
        c?.y &&
        b.y.abs().lt(a.y.abs()) &&
        b.y.abs().lt(c.y.abs()) &&
        a.y.isNegative() === c.y.isNegative()
      ) {
        if (a.y.isNegative() === b.y.isNegative()) found.push({ lo: a.x, hi: c.x, touch: true });
      }
    }
    found.sort((p, q) => p.lo.plus(p.hi).abs().cmp(q.lo.plus(q.hi).abs()));
    const narrowed: { lo: Dec; hi: Dec; touch?: boolean }[] = [];
    for (const bracket of found) {
      if (narrowed.length > SHOWN_ROOTS + 2) break;
      if (bracket.touch || bracket.lo.eq(bracket.hi)) {
        narrowed.push(bracket);
        continue;
      }
      let { lo, hi } = bracket;
      let flo = f(lo)!;
      let fhi = f(hi)!;
      const before = D.max(flo.abs(), fhi.abs());
      let pole = false;
      for (let k = 0; k < 16; k++) {
        const mid = lo.plus(hi).div(2);
        const fm = f(mid);
        if (!fm) {
          pole = true;
          break;
        }
        if (fm.isZero()) {
          lo = hi = mid;
          flo = fhi = fm;
          break;
        }
        if (fm.isNegative() === flo.isNegative()) [lo, flo] = [mid, fm];
        else [hi, fhi] = [mid, fm];
      }
      // Around a root both ends shrink towards zero; around a pole they grow without bound.
      if (D.min(flo.abs(), fhi.abs()).gt(before)) pole = true;
      if (!pole) narrowed.push({ lo, hi });
    }
    return narrowed;
  });

  // Phase 2, at full precision: the secant method converges in a handful of steps.
  const roots: Dec[] = [];
  for (const bracket of brackets) {
    let x0 = bracket.lo;
    let x1 = bracket.touch ? bracket.lo.plus(bracket.hi).div(2) : bracket.hi;
    if (bracket.touch) {
      // Minimise |f| by Newton's method on a numeric derivative.
      const h = d("1e-10");
      x1 = polish(
        (v) => f(v) ?? ZERO,
        (v) => (f(v.plus(h)) ?? ZERO).minus(f(v.minus(h)) ?? ZERO).div(h.times(2)),
        x1,
      );
    } else if (!x0.eq(x1)) {
      let f0 = f(x0);
      let f1 = f(x1);
      for (let k = 0; k < 40 && f0 && f1 && !f1.isZero(); k++) {
        const slope = f1.minus(f0);
        if (slope.isZero()) break;
        let next = x1.minus(f1.times(x1.minus(x0)).div(slope));
        // Never leave the interval the sign change was found in.
        if (next.lt(bracket.lo) || next.gt(bracket.hi)) next = bracket.lo.plus(bracket.hi).div(2);
        [x0, f0, x1] = [x1, f1, next];
        f1 = f(x1);
        if (x1.minus(x0).abs().lte(D.max(ONE, x1.abs()).times("1e-34"))) break;
      }
    }
    const y = f(x1);
    if (!y || y.abs().gt("1e-20")) continue;
    if (!roots.some((r) => r.minus(x1).abs().lte(D.max(ONE, x1.abs()).times("1e-10"))))
      roots.push(x1);
  }

  if (roots.length === 0) return { text: "no solution found" };
  roots.sort((a, b) => a.abs().cmp(b.abs()));
  const kept = roots.slice(0, SHOWN_ROOTS).sort((a, b) => a.cmp(b));
  const shown = kept.map((x) => {
    const s = show(x, settings);
    if (!s.exact) return s;
    // "Exact" has to be earned: the short decimal must satisfy the equation exactly.
    const y = f(present(x).toDecimalPlaces(12));
    return y && y.isZero() ? s : show(x, settings, true);
  });
  return listRoots(name, shown, roots.length > SHOWN_ROOTS);
}

// ── linear systems ─────────────────────────────────────────────────────────────────────────

function solveSystem(
  equations: Equation[],
  unknowns: string[],
  ev: Evaluator,
  settings: EngineSettings,
): Solved {
  const n = unknowns.length;
  const residual = (eq: Equation, point: Dec[]): Dec => {
    const frame = new Map(unknowns.map((name, i) => [name, num(point[i])]));
    const v = ev.withFrame(frame, () => ev.add(ev.eval(eq.l), ev.eval(eq.r), -1));
    if (v.kind === "date") throw new CalcError("Equations need numbers, not dates");
    return v.n;
  };
  const origin = unknowns.map(() => ZERO);
  // Probe each equation: its constant term, the coefficient of each unknown, and a check that
  // it really is linear.
  const rows = equations.map((eq) => {
    const c0 = residual(eq, origin);
    const coeffs = unknowns.map((_, i) =>
      residual(
        eq,
        origin.map((z, j) => (i === j ? ONE : z)),
      ).minus(c0),
    );
    const probe = unknowns.map((_, i) => d(i + 2).div(7));
    const expected = coeffs.reduce((sum, c, i) => sum.plus(c.times(probe[i])), c0);
    const scale = D.max(ONE, expected.abs());
    if (residual(eq, probe).minus(expected).abs().gt(scale.times("1e-24"))) {
      throw new CalcError("Only linear equations can be solved together");
    }
    return [...coeffs, c0.neg()];
  });
  // Gaussian elimination with partial pivoting.
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (rows[r][col].abs().gt(rows[pivot][col].abs())) pivot = r;
    if (present(rows[pivot][col]).abs().lt("1e-28")) {
      const inconsistent = rows
        .slice(col)
        .some(
          (row) =>
            row.slice(0, n).every((c) => present(c).abs().lt("1e-28")) &&
            present(row[n]).abs().gt("1e-28"),
        );
      return { text: inconsistent ? "no solution" : "no single solution" };
    }
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = rows[r][col].div(rows[col][col]);
      rows[r] = rows[r].map((v, k) => v.minus(factor.times(rows[col][k])));
    }
  }
  const shown = unknowns.map((_, i) => show(rows[i][n].div(rows[i][i]), settings));
  return {
    text: unknowns
      .map((name, i) => `${name} ${shown[i].exact ? "=" : "≈"} ${shown[i].text}`)
      .join(", "),
    full: unknowns
      .map((name, i) => `${name} ${shown[i].exact ? "=" : "≈"} ${shown[i].full}`)
      .join(", "),
    approx: shown.some((s) => !s.exact),
  };
}

// ── entry point ────────────────────────────────────────────────────────────────────────────

function solveOne(eq: Equation, name: string, ev: Evaluator, settings: EngineSettings): Solved {
  const env = new Map<string, Poly>([[name, [ZERO, ONE]]]);
  const left = toPoly(eq.l, env, ev);
  const right = left && toPoly(eq.r, env, ev);
  if (left && right) return solvePolynomial(padd(left, right, -1), name, settings);
  // Not a polynomial: evaluate L − R numerically. Points where it is undefined are skipped.
  const f = (x: Dec): Dec | undefined => {
    try {
      const v = ev.withFrame(new Map([[name, num(x)]]), () =>
        ev.add(ev.eval(eq.l), ev.eval(eq.r), -1),
      );
      return v.kind === "date" || !v.n.isFinite() ? undefined : v.n;
    } catch (err) {
      if (err instanceof Pending) throw err;
      if (err instanceof CalcError) return undefined;
      throw err;
    }
  };
  // If it cannot be evaluated anywhere, say why instead of "no solution found".
  if ([0.5, 1.5, -0.5, 7.3].every((x) => f(d(x)) === undefined)) {
    ev.withFrame(new Map([[name, num(d(1.5))]]), () => ev.add(ev.eval(eq.l), ev.eval(eq.r), -1));
  }
  return solveNumerically(f, name, settings);
}

/**
 * Solve the line marked `self`. Its neighbours matter when they share unknowns with it: as
 * many equations as unknowns make a system, which is answered on its last line.
 */
export function solveGroup(lines: SolveLine[], ev: Evaluator, host: EvalHost): Solved {
  const settings = host.env.settings;
  const self = lines.findIndex((l) => l.self);
  const unknowns = lines.map((l, i) => {
    try {
      return unknownsOf(l.stmt, host);
    } catch (err) {
      if (i === self) throw err;
      return [];
    }
  });

  // The lines connected to this one through shared unknowns.
  const group = new Set([self]);
  const names = new Set(unknowns[self]);
  for (let grew = true; grew;) {
    grew = false;
    lines.forEach((_, i) => {
      if (group.has(i) || !unknowns[i].some((u) => names.has(u))) return;
      group.add(i);
      unknowns[i].forEach((u) => names.add(u));
      grew = true;
    });
  }
  const members = [...group].sort((a, b) => a - b);
  const equations = members.flatMap((i) => lines[i].stmt.eqs);
  const own = lines[self].stmt.eqs;

  if (names.size === 1) {
    // One unknown: each line stands alone (two lines in `x` are two questions, not a system).
    const [name] = unknowns[self];
    if (own.length === 1) return solveOne(own[0], name, ev, settings);
    throw new CalcError(`${own.length} equations for one unknown: put each on its own line`);
  }
  // In the order the unknowns first appear, reading the lines top to bottom.
  const ordered = [...new Set(members.flatMap((i) => unknowns[i]))];
  if (equations.length !== ordered.length) {
    const list = ordered.join(", ");
    throw new CalcError(
      `${ordered.length} unknowns (${list}) need ${ordered.length} equations; there ${equations.length === 1 ? "is" : "are"} ${equations.length}`,
    );
  }
  if (self !== members[members.length - 1]) {
    return { note: "Part of a system of equations — solved on the last line" };
  }
  return solveSystem(equations, ordered, ev, settings);
}
