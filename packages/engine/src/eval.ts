import type { ConvTarget, Node, NumberFormat } from "./ast";
import {
  addSnap,
  d,
  D,
  E,
  fromBigInt,
  HUNDRED,
  isInt,
  ONE,
  PHI,
  PI,
  present,
  toBigInt,
  type Dec,
} from "./decimal";
import { asUnit, currencyUnit } from "./currency";
import {
  addCalendar,
  calendarDaysBetween,
  daysInMonth,
  fromWall,
  relativeWeekday,
  startOfDay,
  toWall,
} from "./dates";
import { unitText } from "./format";
import { callBuiltin } from "./functions";
import { liveKey } from "./markets";
import {
  CalcError,
  combine,
  compatible,
  convert,
  powUnit,
  simpleUnit,
  type UnitCtx,
} from "./quantity";
import type {
  DateValue,
  EvalEnv,
  NumFormat,
  NumValue,
  PctValue,
  Quote,
  Unit,
  Value,
  ZoneRef,
} from "./types";
import { DAY, HOUR, MONTH, unitOf, WEEK, YEAR } from "./units";

export interface ScopeFunction {
  params: string[];
  body: Node;
}

export type ScopeEntry = { kind: "var"; value: Value } | { kind: "fn"; fn: ScopeFunction };

/** What the evaluator needs from whoever owns the sheet. */
export interface EvalHost {
  env: EvalEnv;
  lookup(name: string): ScopeEntry | undefined;
  aggregate(fn: "sum" | "avg" | "prev" | "count"): Value;
  /** The result depends on the clock at this granularity. */
  clock(granularity: "minute" | "day"): void;
  /** A live quote. Throws `Pending` while it loads and `CalcError` when there is none. */
  quote(key: string): Quote;
}

export const num = (n: Dec, unit: Unit | null = null, fmt?: NumFormat): NumValue => ({
  kind: "num",
  n,
  unit,
  ...(fmt ? { fmt } : {}),
});
export const pct = (n: Dec): PctValue => ({ kind: "pct", n });

const MS_PER_DAY = 86400000;

export class Evaluator {
  private frames: Map<string, Value>[] = [];
  readonly units: UnitCtx;

  constructor(readonly host: EvalHost) {
    this.units = {
      settings: host.env.settings,
      currencyRate: (def) => {
        if (def.id === "USD") return ONE;
        return d(host.quote(def.crypto ? liveKey.crypto(def.id) : liveKey.fx(def.id)).price);
      },
    };
  }

  private get env(): EvalEnv {
    return this.host.env;
  }

  /** Evaluate with extra names bound (function arguments, solver unknowns). */
  withFrame<T>(frame: Map<string, Value>, run: () => T): T {
    if (this.frames.length > 60) throw new CalcError("Functions are nested too deeply");
    this.frames.push(frame);
    try {
      return run();
    } finally {
      this.frames.pop();
    }
  }

  // ── nodes ────────────────────────────────────────────────────────────────────────────────

  eval(n: Node): Value {
    switch (n.k) {
      case "num":
        return num(n.v);
      case "const":
        return num({ pi: PI, e: E, phi: PHI, tau: PI.times(2) }[n.name]);
      case "name": {
        const local = this.frames[this.frames.length - 1]?.get(n.name);
        if (local) return local;
        const entry = this.host.lookup(n.name);
        if (!entry) throw new CalcError(`Unknown name “${n.name}”`);
        if (entry.kind === "fn")
          throw new CalcError(`“${n.name}” is a function: write ${n.name}(…)`);
        return entry.value;
      }
      case "unit": {
        const [unit, alt] = n.cands;
        if (!n.e) return { kind: "num", n: ONE, unit, alt };
        const v = this.eval(n.e);
        if (v.kind !== "num") {
          throw new CalcError(
            `${unitText(unit)} can't follow ${v.kind === "pct" ? "a percentage" : "a date"}`,
          );
        }
        if (!v.unit) return { kind: "num", n: v.n, unit, alt };
        return this.mul(v, num(ONE, unit));
      }
      case "pct": {
        const v = this.eval(n.e);
        if (v.kind === "pct") return v;
        if (v.kind !== "num" || v.unit) throw new CalcError("% needs a plain number before it");
        return pct(v.n);
      }
      case "neg": {
        const v = this.eval(n.e);
        if (v.kind === "date") throw new CalcError("A date can't be negative");
        return { ...v, n: v.n.neg() };
      }
      case "bitnot":
        return num(fromBigInt(-this.integer(this.eval(n.e), "NOT") - 1n));
      case "fact":
        return callBuiltin(this, "fact", [this.eval(n.e)]);
      case "bin":
        return this.binary(n.op, this.eval(n.a), this.eval(n.b));
      case "adj": {
        const a = this.eval(n.a);
        const b = this.eval(n.b);
        // `5 ft 6 in`, `1 h 30 min`: two quantities of one kind side by side add up.
        const quantities = a.kind === "num" && b.kind === "num" && a.unit && b.unit;
        if (quantities && n.b.k === "unit" && n.b.e !== null && this.reconcile(a, b))
          return this.add(a, b, 1);
        return this.mul(a, b);
      }
      case "call": {
        if (!n.user)
          return callBuiltin(
            this,
            n.fn,
            n.args.map((a) => this.eval(a)),
          );
        const entry = this.host.lookup(n.fn);
        if (!entry) throw new CalcError(`Unknown function “${n.fn}”`);
        if (entry.kind !== "fn") throw new CalcError(`“${n.fn}” is not a function`);
        const { params, body } = entry.fn;
        if (params.length !== n.args.length) {
          throw new CalcError(
            `${n.fn}() takes ${params.length} argument${params.length === 1 ? "" : "s"}`,
          );
        }
        const args = n.args.map((a) => this.eval(a));
        return this.withFrame(new Map(params.map((p, i) => [p, args[i]])), () => this.eval(body));
      }
      case "conv":
        return this.convertTo(this.eval(n.e), n.target);
      case "agg":
        return this.host.aggregate(n.fn);
      case "live": {
        if (n.kind === "index") return num(d(this.host.quote(liveKey.index(n.symbol)).price));
        const q = this.host.quote(liveKey.stock(n.symbol));
        const cur = q.currency ? currencyUnit(q.currency) : undefined;
        return num(d(q.price), cur ? asUnit(cur) : null);
      }
      case "ratio":
        return this.ratio(n.op, this.eval(n.a), this.eval(n.b));
      case "now":
      case "date":
      case "time":
      case "relday":
      case "relspan":
      case "at":
      case "zonenow":
        return this.dateNode(n);
      case "span":
        return this.span(n);
      case "shift": {
        const amount = this.eval(n.amount);
        const unit = amount.kind === "num" ? simpleUnit(amount.unit) : undefined;
        if (amount.kind !== "num" || unit?.kind !== "time") {
          throw new CalcError("Expected a length of time here, like “3 weeks”");
        }
        let base: Value;
        if (n.base) base = this.eval(n.base);
        else {
          const fine = unit.factor.lt(86400);
          base = this.dateNode({ k: "now", kw: fine ? "now" : "today" });
        }
        if (base.kind !== "date") throw new CalcError("Expected a date here");
        return this.shiftDate(base, amount, n.dir);
      }
    }
  }

  // ── arithmetic ───────────────────────────────────────────────────────────────────────────

  binary(op: string, a: Value, b: Value): Value {
    switch (op) {
      case "+":
        return this.add(a, b, 1);
      case "-":
        return this.add(a, b, -1);
      case "*":
        return this.mul(a, b);
      case "/":
        return this.div(a, b);
      case "^":
        return this.pow(a, b);
      case "mod":
        return this.mod(a, b);
      case "and":
        return num(fromBigInt(this.integer(a, "AND") & this.integer(b, "AND")));
      case "or":
        return num(fromBigInt(this.integer(a, "OR") | this.integer(b, "OR")));
      case "xor":
        return num(fromBigInt(this.integer(a, "XOR") ^ this.integer(b, "XOR")));
      case "shl":
      case "shr": {
        const x = this.integer(a, "A shift");
        const by = this.integer(b, "A shift");
        if (by < 0n || by > 4096n) throw new CalcError("Shift amount must be between 0 and 4096");
        return num(fromBigInt(op === "shl" ? x << by : x >> by));
      }
      case "of":
        if (a.kind === "pct" || (a.kind === "num" && !a.unit)) return this.mul(a, b);
        throw new CalcError("“of” needs a percentage or a fraction before it");
      case "on":
      case "off":
        if (a.kind !== "pct") throw new CalcError(`“${op}” needs a percentage before it`);
        return this.add(b, a, op === "on" ? 1 : -1);
      default:
        throw new CalcError(`Unknown operator ${op}`);
    }
  }

  /** A whole, unit-less number as a BigInt. */
  integer(v: Value, what: string): bigint {
    if (v.kind !== "num" || v.unit || !isInt(v.n))
      throw new CalcError(`${what} needs whole numbers`);
    return toBigInt(v.n);
  }

  /** A plain number: percentages count as fractions. */
  plain(v: Value, what: string): Dec {
    if (v.kind === "pct") return v.n.div(HUNDRED);
    if (v.kind !== "num" || v.unit) throw new CalcError(`${what} must be a plain number`);
    return v.n;
  }

  /** Pick readings of two quantities (an ambiguous word has two) that share a dimension. */
  reconcile(a: NumValue, b: NumValue): [Unit, Unit] | undefined {
    for (const ua of [a.unit, a.alt]) {
      for (const ub of [b.unit, b.alt]) if (ua && ub && compatible(ua, ub)) return [ua, ub];
    }
    return undefined;
  }

  add(a: Value, b: Value, sign: 1 | -1): Value {
    if (a.kind === "date" || b.kind === "date") {
      if (a.kind === "date" && b.kind === "date") {
        if (sign === 1) throw new CalcError("Two dates can't be added");
        return this.dateDiff(a, b);
      }
      if (a.kind === "date") return this.shiftDate(a, b, sign);
      if (sign === 1) return this.shiftDate(b as DateValue, a, 1);
      throw new CalcError("A date can't be subtracted from a number");
    }
    const signed = (x: Dec) => (sign === 1 ? x : x.neg());
    if (a.kind === "pct" && b.kind === "pct") return pct(addSnap(a.n, signed(b.n)));
    // 150 + 20% grows by a fifth; $80 - 15% takes 15% off.
    if (b.kind === "pct") {
      const base = a as NumValue;
      return num(base.n.times(ONE.plus(signed(b.n).div(HUNDRED))), base.unit, base.fmt);
    }
    if (a.kind === "pct") {
      const base = b as NumValue;
      if (sign === 1) return num(base.n.times(ONE.plus(a.n.div(HUNDRED))), base.unit, base.fmt);
      if (base.unit) throw new CalcError(`Can't subtract ${unitText(base.unit)} from a percentage`);
      return num(addSnap(a.n.div(HUNDRED), base.n.neg()));
    }
    // A bare number takes the unit of the quantity beside it: `$80 + 20`.
    if (!a.unit || !b.unit)
      return num(addSnap(a.n, signed(b.n)), a.unit ?? b.unit, a.unit ? a.fmt : b.fmt);
    const pair = this.reconcile(a, b);
    if (!pair) {
      throw new CalcError(
        `Can't ${sign === 1 ? "add" : "subtract"} ${unitText(a.unit)} and ${unitText(b.unit)}`,
      );
    }
    const [ua, ub] = pair;
    const bn = convert(signed(b.n), ub, ua, this.units, true);
    return num(addSnap(a.n, bn), ua, this.timeFormat(a, b, ua, ub));
  }

  /** Mixed time units read best as parts: `1.5 h + 45 min` → `2 h 15 min`. */
  private timeFormat(a: NumValue, b: NumValue, ua: Unit, ub: Unit): NumFormat | undefined {
    const ra = simpleUnit(ua)?.timeRank;
    const rb = simpleUnit(ub)?.timeRank;
    if (ra === undefined || rb === undefined) return undefined;
    const from = Math.min(ra, rb, a.fmt?.timeParts?.from ?? ra, b.fmt?.timeParts?.from ?? rb);
    const to = Math.max(ra, rb, a.fmt?.timeParts?.to ?? ra, b.fmt?.timeParts?.to ?? rb);
    return from === to ? undefined : { timeParts: { from, to } };
  }

  mul(a: Value, b: Value): Value {
    if (a.kind === "date" || b.kind === "date") throw new CalcError("A date can't be multiplied");
    if (a.kind === "pct" && b.kind === "pct") return pct(a.n.times(b.n).div(HUNDRED));
    if (a.kind === "pct") [a, b] = [b, a];
    if (b.kind === "pct") {
      const base = a as NumValue;
      return num(base.n.times(b.n).div(HUNDRED), base.unit, base.fmt);
    }
    const x = a as NumValue;
    const { unit, scale } = combine(x.unit, b.unit, 1, this.units);
    const fmt = x.unit && !b.unit ? x.fmt : !x.unit && b.unit ? b.fmt : undefined;
    return num(x.n.times(b.n).times(scale), unit, unit ? fmt : undefined);
  }

  div(a: Value, b: Value): Value {
    if (a.kind === "date" || b.kind === "date") throw new CalcError("A date can't be divided");
    if (b.n.isZero()) throw new CalcError("Division by zero");
    if (a.kind === "pct" && b.kind === "pct") return num(a.n.div(b.n));
    if (b.kind === "pct")
      return num(a.n.times(HUNDRED).div(b.n), (a as NumValue).unit, (a as NumValue).fmt);
    if (a.kind === "pct") {
      if (b.unit) throw new CalcError(`Can't divide a percentage by ${unitText(b.unit)}`);
      return pct(a.n.div(b.n));
    }
    const { unit, scale } = combine(a.unit, b.unit, -1, this.units);
    return num(a.n.div(b.n).times(scale), unit, unit && !b.unit ? a.fmt : undefined);
  }

  pow(a: Value, b: Value): Value {
    if (a.kind === "date") throw new CalcError("A date can't be raised to a power");
    const exp = this.plain(b, "An exponent");
    if (a.kind === "pct") return num(powDec(a.n.div(HUNDRED), exp));
    const n = powDec(a.n, exp);
    if (!a.unit) return num(n);
    return num(n, powUnit(a.unit, exp.toNumber()));
  }

  mod(a: Value, b: Value): Value {
    if (a.kind !== "num" || b.kind !== "num") throw new CalcError("mod needs two numbers");
    let bn = b.n;
    if (a.unit && b.unit) {
      const pair = this.reconcile(a, b);
      if (!pair) throw new CalcError(`Can't take ${unitText(a.unit)} mod ${unitText(b.unit)}`);
      bn = convert(b.n, pair[1], pair[0], this.units, true);
    }
    if (bn.isZero()) throw new CalcError("Division by zero");
    // Floored: the result takes the sign of the divisor, as in mathematics.
    return num(a.n.minus(bn.times(a.n.div(bn).floor())), a.unit ?? b.unit);
  }

  ratio(op: "whatpct" | "ofwhat" | "onwhat" | "offwhat" | "pctchange", a: Value, b: Value): Value {
    if (a.kind === "date" || b.kind === "date")
      throw new CalcError("Percentages need numbers, not dates");
    switch (op) {
      case "whatpct": {
        const r = this.div(a, b);
        if (r.kind !== "num" || r.unit) throw new CalcError("Those two amounts can't be compared");
        return pct(r.n.times(HUNDRED));
      }
      case "pctchange": {
        const change = this.div(this.add(b, a, -1), a);
        if (change.kind !== "num" || change.unit)
          throw new CalcError("Those two amounts can't be compared");
        return pct(change.n.times(HUNDRED));
      }
      default: {
        if (b.kind !== "pct") throw new CalcError("Expected a percentage, like “20% of what”");
        const fraction = b.n.div(HUNDRED);
        const divisor =
          op === "ofwhat" ? fraction : op === "onwhat" ? ONE.plus(fraction) : ONE.minus(fraction);
        return this.div(a, num(divisor));
      }
    }
  }

  // ── conversions ──────────────────────────────────────────────────────────────────────────

  private zone(z: ZoneRef): ZoneRef {
    return z.id === "local" ? { id: this.env.timeZone, label: "" } : z;
  }

  convertTo(v: Value, target: ConvTarget): Value {
    if (target.fmt) return this.reformat(v, target.fmt, target.text);
    if (v.kind === "date") {
      if (!target.zone) throw new CalcError(`A date can't be converted to ${target.text}`);
      return { ...v, zone: this.zone(target.zone), show: v.show === "date" ? "datetime" : v.show };
    }
    if (v.kind === "pct") throw new CalcError(`A percentage can't be converted to ${target.text}`);
    if (!target.units)
      throw new CalcError(`${target.text} is a time zone; expected a time before “in”`);
    if (!v.unit) return num(v.n, target.units[0]);
    for (const from of [v.unit, v.alt]) {
      for (const to of target.units) {
        if (from && compatible(from, to)) return num(convert(v.n, from, to, this.units), to);
      }
    }
    throw new CalcError(`Can't convert ${unitText(v.unit)} to ${unitText(target.units[0])}`);
  }

  private reformat(v: Value, fmt: NumberFormat, text: string): Value {
    switch (fmt) {
      case "hex":
      case "bin":
      case "oct": {
        if (v.kind !== "num" || v.unit || !isInt(v.n))
          throw new CalcError(`${text} needs a whole number`);
        return num(v.n, null, { base: fmt === "hex" ? 16 : fmt === "bin" ? 2 : 8 });
      }
      case "dec":
        if (v.kind !== "num") throw new CalcError("Expected a number");
        return num(v.n, v.unit);
      case "sci":
        if (v.kind !== "num") throw new CalcError("Expected a number");
        return num(v.n, v.unit, { sci: true });
      case "pct":
        if (v.kind === "pct") return v;
        if (v.kind !== "num" || v.unit)
          throw new CalcError("Only a plain number can be shown as a percentage");
        return pct(v.n.times(HUNDRED));
      case "unix":
        if (v.kind !== "date") throw new CalcError("Expected a date or time before “in unix”");
        return num(d(Math.floor(v.t / 1000)), null, { plain: true });
      case "date":
      case "iso": {
        let date: DateValue;
        if (v.kind === "date") date = fmt === "date" ? { ...v, show: "date" } : v;
        else {
          if (v.kind !== "num" || v.unit) throw new CalcError("Expected a Unix timestamp");
          // Timestamps this large are milliseconds.
          const ms = v.n.abs().gte("1e11") ? v.n : v.n.times(1000);
          if (ms.abs().gt("8.64e15")) throw new CalcError("That timestamp is out of range");
          date = { kind: "date", t: ms.round().toNumber(), show: "datetime" };
        }
        return fmt === "iso" ? { ...date, iso: true } : date;
      }
    }
  }

  // ── dates ────────────────────────────────────────────────────────────────────────────────

  private dateNode(n: Node): DateValue {
    const tz = this.env.timeZone;
    const now = this.env.now;
    switch (n.k) {
      case "now": {
        if (n.kw === "now" || n.kw === "time") {
          this.host.clock("minute");
          return { kind: "date", t: now, show: n.kw === "time" ? "time" : "datetime" };
        }
        this.host.clock("day");
        const start = startOfDay(tz, now);
        const days = n.kw === "tomorrow" ? 1 : n.kw === "yesterday" ? -1 : 0;
        return { kind: "date", t: days ? addCalendar(tz, start, { days }) : start, show: "date" };
      }
      case "date": {
        let y = n.y;
        if (y === undefined) {
          this.host.clock("day");
          y = toWall(tz, now).y;
        }
        if (n.d > daysInMonth(y, n.mo)) throw new CalcError("That date doesn't exist");
        return { kind: "date", t: fromWall(tz, y, n.mo, n.d), show: "date" };
      }
      case "time": {
        this.host.clock("day");
        const zone = n.zone ? this.zone(n.zone) : undefined;
        const w = toWall(zone?.id ?? tz, now);
        return {
          kind: "date",
          t: fromWall(zone?.id ?? tz, w.y, w.mo, w.d, n.h, n.m, n.s),
          show: "time",
          ...(zone?.label ? { zone } : {}),
        };
      }
      case "at": {
        const date = this.eval(n.date);
        if (date.kind !== "date" || n.time.k !== "time")
          throw new CalcError("Expected a date and a time");
        const zone = n.time.zone ? this.zone(n.time.zone) : undefined;
        const w = toWall(tz, date.t);
        return {
          kind: "date",
          t: fromWall(zone?.id ?? tz, w.y, w.mo, w.d, n.time.h, n.time.m, n.time.s),
          show: "datetime",
          ...(zone?.label ? { zone } : {}),
        };
      }
      case "relday":
        this.host.clock("day");
        return { kind: "date", t: relativeWeekday(tz, now, n.dow, n.which), show: "date" };
      case "relspan": {
        this.host.clock("day");
        const step = n.which === "next" ? 1 : n.which === "last" ? -1 : 0;
        const delta =
          n.span === "week"
            ? { days: 7 * step }
            : n.span === "month"
              ? { months: step }
              : { years: step };
        return { kind: "date", t: addCalendar(tz, startOfDay(tz, now), delta), show: "date" };
      }
      case "zonenow":
        this.host.clock("minute");
        return { kind: "date", t: now, show: "time", zone: this.zone(n.zone) };
      default:
        throw new CalcError("Expected a date");
    }
  }

  /** A date node, with a year-less date read as the coming one (`until`) or the last one (`since`). */
  private anchoredDate(n: Node, mode?: "until" | "since"): DateValue {
    const v = this.eval(n);
    if (v.kind !== "date") throw new CalcError("Expected a date here");
    if (n.k !== "date" || n.y !== undefined || !mode) return v;
    const tz = this.env.timeZone;
    const today = startOfDay(tz, this.env.now);
    if (mode === "until" && v.t < today) return { ...v, t: addCalendar(tz, v.t, { years: 1 }) };
    if (mode === "since" && v.t > today) return { ...v, t: addCalendar(tz, v.t, { years: -1 }) };
    return v;
  }

  private span(n: Extract<Node, { k: "span" }>): Value {
    let from: DateValue;
    let to: DateValue;
    if (n.mode === "between") {
      from = this.anchoredDate(n.a);
      to = this.anchoredDate(n.b!);
      if (to.t < from.t) [from, to] = [to, from];
    } else {
      const target = this.anchoredDate(n.a, n.mode);
      const here = this.dateNode({ k: "now", kw: target.show === "date" ? "today" : "now" });
      [from, to] = n.mode === "until" ? [here, target] : [target, here];
    }
    const diff = this.dateDiff(to, from);
    if (!n.units) return diff;
    return num(convert(diff.n, diff.unit!, n.units[0], this.units), n.units[0]);
  }

  /** `a − b` as a duration: whole days between two dates, otherwise hours and minutes. */
  dateDiff(a: DateValue, b: DateValue): NumValue {
    if (a.show === "date" && b.show === "date") {
      return num(d(calendarDaysBetween(this.env.timeZone, b.t, a.t)), unitOf(DAY));
    }
    const ms = a.t - b.t;
    const seconds = ms % 60000 !== 0;
    if (Math.abs(ms) >= 2 * MS_PER_DAY) {
      return num(d(ms).div(MS_PER_DAY), unitOf(DAY), {
        timeParts: { from: 1, to: seconds ? 4 : 3 },
      });
    }
    return num(d(ms).div(3600000), unitOf(HOUR), { timeParts: { from: 2, to: seconds ? 4 : 3 } });
  }

  shiftDate(date: DateValue, by: Value, sign: 1 | -1): DateValue {
    if (by.kind !== "num") throw new CalcError("Only a length of time can be added to a date");
    // A bare number counts days: `today + 3`.
    const unit = by.unit ? simpleUnit(by.unit) : DAY;
    if (!unit || unit.kind !== "time") {
      throw new CalcError(`Can't add ${unitText(by.unit)} to a date`);
    }
    const n = present(sign === 1 ? by.n : by.n.neg());
    const tz = date.zone?.id ?? this.env.timeZone;
    const whole = n.isInteger() && n.abs().lt(1e6);
    // Calendar units move on the calendar; a month is not a fixed number of days.
    if (whole && unit.factor.gte(MONTH.factor)) {
      const months = n.times(unit.factor.div(MONTH.factor)).toNumber();
      if (unit === MONTH || unit.factor.mod(YEAR.factor).isZero()) {
        return { ...date, t: addCalendar(tz, date.t, { months: Math.round(months) }) };
      }
    }
    if (whole && (unit === DAY || unit === WEEK)) {
      return {
        ...date,
        t: addCalendar(tz, date.t, { days: n.toNumber() * (unit === WEEK ? 7 : 1) }),
      };
    }
    const ms = n.times(unit.factor).times(1000);
    if (ms.abs().gt("8.64e15")) throw new CalcError("That date is out of range");
    const t = date.t + ms.round().toNumber();
    const show = date.show === "date" && !ms.mod(MS_PER_DAY).isZero() ? "datetime" : date.show;
    return { ...date, t, show };
  }
}

/** Real-valued power with exact results for whole exponents. */
export function powDec(base: Dec, exp: Dec): Dec {
  let r: Dec;
  if (exp.isInteger()) {
    if (exp.abs().gt(1e6)) throw new CalcError("That exponent is too large");
    if (base.isZero() && exp.isNegative()) throw new CalcError("Division by zero");
    r = base.pow(exp);
  } else if (base.isNegative()) {
    // An odd root of a negative number is real: (-8)^(1/3) = -2.
    const root = present(ONE.div(exp));
    if (!root.isInteger() || root.mod(2).isZero()) throw new CalcError("That has no real value");
    r = base.abs().pow(exp).neg();
  } else {
    r = D.pow(base, exp);
  }
  if (!r.isFinite()) throw new CalcError("The result is too large");
  return r;
}
