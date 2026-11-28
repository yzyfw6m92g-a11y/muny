import { d, ZERO } from "./decimal";
import type { BinOp, ConvTarget, Node, NumberFormat, Stmt } from "./ast";
import { lex, type Token } from "./lexer";
import { asUnit, currencyUnit, dollarCurrency, isDollarWord, symbolCurrency } from "./currency";
import { DEGREE, lookupSymbol, lookupUnit, lookupUnitPhrase, unitOf, UNITS } from "./units";
import { fixedOffsetZone, lookupZone } from "./timezones";
import { monthNumber, weekdayNumber } from "./dates";
import { companySymbol, TICKER_WORD } from "./markets";
import type { EngineSettings, HighlightClass, Span, Unit, ZoneRef } from "./types";

export interface ParseEnv {
  settings: EngineSettings;
  /** What a name currently refers to in the sheet. */
  kind(name: string): "var" | "fn" | undefined;
}

export interface Parsed {
  stmt: Stmt;
  spans: Span[];
  /** Every identifier on the line: its meaning could change if the sheet defines that name. */
  names: string[];
  /** Prose the parser could not read that may be worth translating. */
  language: boolean;
}

/** Built-in functions: [fewest arguments, most arguments, usable without parentheses]. */
export const FUNCTIONS: Record<string, [number, number, boolean?]> = {};
for (const name of "sin cos tan asin acos atan arcsin arccos arctan sinh cosh tanh asinh acosh atanh sec csc cot ln log2 log10 exp sqrt cbrt abs floor ceil trunc".split(
  " ",
))
  FUNCTIONS[name] = [1, 1, true];
Object.assign(FUNCTIONS, {
  log: [1, 2, true],
  round: [1, 2],
  sign: [1, 1],
  fact: [1, 1],
  factorial: [1, 1],
  root: [2, 2],
  pow: [2, 2],
  mod: [2, 2],
  atan2: [2, 2],
  hypot: [1, Infinity],
  ncr: [2, 2],
  npr: [2, 2],
  choose: [2, 2],
  comb: [2, 2],
  perm: [2, 2],
  gcd: [2, Infinity],
  lcm: [2, Infinity],
  min: [1, Infinity],
  max: [1, Infinity],
  sum: [1, Infinity],
  avg: [1, Infinity],
  mean: [1, Infinity],
  average: [1, Infinity],
  median: [1, Infinity],
  pmt: [3, 3],
  fv: [3, 4],
  pv: [3, 3],
  compound: [3, 4],
} satisfies Record<string, [number, number, boolean?]>);

/** Words that are part of the syntax and can never be variable names. */
export const RESERVED = new Set(
  (
    "in into to as of on off per mod and or xor not plus minus times with without is what for from " +
    "until till since between ago after before at solve today now tomorrow yesterday squared cubed " +
    "multiplied divided by choose"
  ).split(" "),
);

/** Denominators for `half of`, `a third of`, `two fifths of` … */
const FRACTION_WORDS: Record<string, number> = {
  half: 2,
  third: 3,
  thirds: 3,
  quarter: 4,
  quarters: 4,
  fourth: 4,
  fourths: 4,
  fifth: 5,
  fifths: 5,
  sixth: 6,
  sixths: 6,
  eighth: 8,
  eighths: 8,
  tenth: 10,
  tenths: 10,
};
/** Counts for `two thirds of`, `three quarters of` … */
const COUNT_WORDS: Record<string, number> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  seven: 7,
  nine: 9,
};

const SCALE_WORDS: Record<string, string> = {
  hundred: "100",
  thousand: "1e3",
  million: "1e6",
  billion: "1e9",
  trillion: "1e12",
  dozen: "12",
  lakh: "1e5",
  lakhs: "1e5",
  crore: "1e7",
  crores: "1e7",
};

const FORMATS: Record<string, NumberFormat> = {
  hex: "hex",
  hexadecimal: "hex",
  bin: "bin",
  binary: "bin",
  oct: "oct",
  octal: "oct",
  dec: "dec",
  decimal: "dec",
  sci: "sci",
  scientific: "sci",
  percent: "pct",
  percentage: "pct",
  pct: "pct",
  unix: "unix",
  timestamp: "unix",
  epoch: "unix",
  date: "date",
  datetime: "date",
  iso: "iso",
};

const IDENT = /^[\p{L}_][\p{L}\p{N}_]*$/u;
const CONVERT_WORD = /^(in|to|as|into)$/;

class ParseError extends Error {
  constructor(
    message: string,
    readonly atEnd: boolean,
    /** Raised with a specific reason (a reserved name, a wrong argument count). */
    readonly definite: boolean,
  ) {
    super(message);
  }
}

function mulUnits(a: Unit, b: Unit, sign: 1 | -1): Unit {
  const parts = a.parts.map((p) => ({ ...p }));
  for (const bp of b.parts) {
    const hit = parts.find((p) => p.u === bp.u);
    if (hit) hit.exp += sign * bp.exp;
    else parts.push({ u: bp.u, exp: sign * bp.exp });
  }
  return { parts: parts.filter((p) => p.exp !== 0) };
}

const powUnit = (u: Unit, n: number): Unit => ({
  parts: u.parts.map((p) => ({ u: p.u, exp: p.exp * n })),
});

function endsWithQuantity(n: Node): boolean {
  if (n.k === "unit") return n.e !== null;
  if (n.k === "adj") return endsWithQuantity(n.b);
  return false;
}

class Parser {
  private p = 0;
  readonly unknown: string[] = [];
  private bound = new Set<string>();
  private solveMode = false;
  operators = 0;

  constructor(
    private readonly toks: Token[],
    private readonly env: ParseEnv,
  ) {}

  // ── token helpers ────────────────────────────────────────────────────────────────────────

  private peek(o = 0): Token {
    return this.toks[Math.min(this.p + o, this.toks.length - 1)];
  }
  private next(cls?: HighlightClass): Token {
    const t = this.toks[this.p];
    if (t.t !== "eof") this.p++;
    if (cls) t.cls = cls;
    return t;
  }
  private isOp(v: string, o = 0): boolean {
    const t = this.peek(o);
    return t.t === "op" && t.s === v;
  }
  private word(o = 0): string | undefined {
    const t = this.peek(o);
    return t.t === "word" ? t.s.toLowerCase() : undefined;
  }
  private isWord(v: string | RegExp, o = 0): boolean {
    const w = this.word(o);
    return w !== undefined && (typeof v === "string" ? w === v : v.test(w));
  }
  private eatOp(v: string): boolean {
    if (!this.isOp(v)) return false;
    this.next();
    return true;
  }
  private eatWord(v: string | RegExp, cls: HighlightClass = "keyword"): boolean {
    if (!this.isWord(v)) return false;
    this.next(cls);
    return true;
  }
  private fail(message?: string): never {
    const t = this.peek();
    throw new ParseError(
      message ?? (t.t === "eof" ? "Unfinished" : `Unexpected “${t.s}”`),
      t.t === "eof",
      message !== undefined,
    );
  }
  private expectOp(v: string) {
    if (!this.eatOp(v)) this.fail();
  }
  private atEnd(): boolean {
    return this.peek().t === "eof";
  }
  /** Raw text of the consecutive word tokens ahead. */
  private wordsAhead(max: number): string[] {
    const out: string[] = [];
    for (let o = 0; o < max && this.peek(o).t === "word"; o++) out.push(this.peek(o).s);
    return out;
  }
  private take(count: number, cls: HighlightClass) {
    for (let k = 0; k < count; k++) this.next(cls);
  }

  /** What a name means in the sheet: user variables and functions win over everything built in. */
  private kindOf(name: string): "var" | "fn" | undefined {
    if (this.bound.has(name)) return "var";
    const kind = this.env.kind(name);
    if (kind) return kind;
    // In an equation, a lone letter is an unknown, not a unit (`solve 2m + 3 = 11`).
    if (this.solveMode && /^\p{L}$/u.test(name) && name !== "e") return "var";
    return undefined;
  }

  // ── statements ───────────────────────────────────────────────────────────────────────────

  parseStatement(): Stmt {
    this.skipFiller();
    const t0 = this.peek();
    const t1 = this.peek(1);
    if (t0.t === "eof") return { s: "text" };
    if (this.isWord("solve") && !this.kindOf(t0.s)) return this.parseSolve();
    const ident = (t0.t === "word" || t0.t === "index") && IDENT.test(t0.s);
    if (ident && t1.t === "op" && t1.s === "(") {
      const def = this.tryFunctionDef();
      if (def) return def;
    }
    if (ident && t1.t === "op" && t1.s === "=") return this.parseAssign();
    const e = this.parseTop();
    if (!this.atEnd()) this.fail();
    return { s: "expr", e };
  }

  /** `what is`, `how much is`, `calculate`, a leading `=`. */
  private skipFiller() {
    if (this.isWord("what") && this.isWord("is", 1)) this.take(2, "keyword");
    else if (this.isWord("what") && this.peek(1).s === "'" && this.isWord("s", 2))
      this.take(3, "keyword");
    else if (this.isWord("how") && this.isWord("much", 1) && this.isWord("is", 2))
      this.take(3, "keyword");
    else if (this.isWord("how") && this.isWord("many", 1)) this.take(2, "keyword");
    else if (this.isWord(/^(calculate|compute|calc|evaluate)$/) && !this.kindOf(this.peek().s))
      this.take(1, "keyword");
    else if (this.isOp("=")) this.next();
  }

  private checkName(name: string) {
    const lower = name.toLowerCase();
    if (RESERVED.has(lower))
      this.fail(`“${name}” is part of the syntax and can't be used as a name`);
    if (FUNCTIONS[lower]) this.fail(`“${name}” is a built-in function`);
  }

  private parseAssign(): Stmt {
    const name = this.peek().s;
    this.checkName(name);
    this.next("variable");
    this.next();
    this.operators++;
    const e = this.parseTop();
    if (!this.atEnd()) this.fail();
    return { s: "assign", name, e };
  }

  private tryFunctionDef(): Stmt | undefined {
    // name ( a , b ) = body
    const params: string[] = [];
    let o = 2;
    for (;;) {
      const t = this.peek(o);
      if (t.t !== "word" || !IDENT.test(t.s)) return undefined;
      params.push(t.s);
      const sep = this.peek(o + 1);
      o += 2;
      if (sep.t === "op" && sep.s === ")") break;
      if (!(sep.t === "op" && (sep.s === "," || sep.s === ";"))) return undefined;
    }
    if (!this.isOp("=", o)) return undefined;
    const name = this.peek().s;
    this.checkName(name);
    this.next("function");
    while (!this.isOp("=")) this.next(this.peek().t === "word" ? "variable" : undefined);
    this.next();
    this.operators++;
    this.bound = new Set(params);
    const body = this.parseTop();
    if (!this.atEnd()) this.fail();
    return { s: "fndef", name, params, body };
  }

  private parseSolve(): Stmt {
    this.next("keyword");
    this.solveMode = true;
    this.operators++;
    // Names after a trailing `for` are unknowns even when the sheet defines them.
    const forVars: string[] = [];
    let forAt = -1;
    for (let i = this.toks.length - 1; i > this.p; i--) {
      if (this.toks[i].t === "word" && this.toks[i].s.toLowerCase() === "for") {
        forAt = i;
        break;
      }
    }
    if (forAt > 0) {
      for (let i = forAt + 1; i < this.toks.length; i++) {
        if (this.toks[i].t === "word" && IDENT.test(this.toks[i].s)) forVars.push(this.toks[i].s);
      }
      this.bound = new Set(forVars);
    }
    const eqs: { l: Node; r: Node }[] = [];
    do {
      const l = this.parseExpr();
      let r: Node = { k: "num", v: ZERO };
      if (this.eatOp("=")) r = this.parseExpr();
      eqs.push({ l, r });
    } while (this.eatOp(",") || this.eatOp(";"));
    if (this.eatWord("for")) {
      while (this.peek().t === "word" || this.isOp(","))
        this.next(this.peek().t === "word" ? "variable" : undefined);
      if (forVars.length === 0) this.fail();
    }
    if (!this.atEnd()) this.fail();
    return { s: "solve", eqs, forVars };
  }

  private isPercentWord(o = 0): boolean {
    return this.isOp("%", o) || this.isWord(/^(percent|percentage|pct)$/, o);
  }

  /** A full expression plus the phrasings that only make sense for a whole line. */
  private parseTop(): Node {
    // what % of 200 is 25
    if (this.isWord("what") && this.isPercentWord(1) && this.isWord("of", 2)) {
      this.take(3, "keyword");
      const whole = this.parseBitOr();
      if (!this.eatWord("is")) this.fail();
      return { k: "ratio", op: "whatpct", a: this.parseExpr(), b: whole };
    }
    const e = this.parseExpr();
    if (this.isWord("is")) {
      this.next("keyword");
      this.operators++;
      // 25 is what % of 200
      if (this.isWord("what") && this.isPercentWord(1)) {
        this.take(2, "keyword");
        if (!this.eatWord("of")) this.fail();
        return { k: "ratio", op: "whatpct", a: e, b: this.parseExpr() };
      }
      // 120 is 20% of what · 120 is 20% on what · 120 is 20% off what
      const p = this.parseImplicit();
      const rel = this.word();
      if (rel !== "of" && rel !== "on" && rel !== "off") this.fail();
      this.next("keyword");
      if (!this.eatWord("what")) this.fail();
      return { k: "ratio", op: `${rel}what` as "ofwhat" | "onwhat" | "offwhat", a: e, b: p };
    }
    // 80 to 100 is what %  ·  80 to 100 as %
    if (this.isWord("to")) {
      this.next("keyword");
      this.operators++;
      const b = this.parseBitOr();
      if (this.eatWord("is")) {
        if (!this.eatWord("what") || !this.isPercentWord()) this.fail();
        this.next("keyword");
      } else if (this.eatWord(/^(as|in)$/)) {
        this.eatWord("a");
        if (!this.isPercentWord()) this.fail();
        this.next("keyword");
      } else this.fail();
      return { k: "ratio", op: "pctchange", a: e, b };
    }
    return e;
  }

  // ── expressions, loosest binding first ───────────────────────────────────────────────────

  parseExpr(): Node {
    let e = this.parseBitOr();
    for (;;) {
      const t = this.peek();
      const isConv = (t.t === "word" && CONVERT_WORD.test(t.s.toLowerCase())) || this.isOp("->");
      if (!isConv) break;
      const save = this.p;
      this.next("keyword");
      // 25 as a % of 200
      if (t.s.toLowerCase() === "as") {
        const o = this.isWord("a") ? 1 : 0;
        if (this.isPercentWord(o) && this.isWord("of", o + 1)) {
          this.take(o + 2, "keyword");
          e = { k: "ratio", op: "whatpct", a: e, b: this.parseBitOr() };
          this.operators++;
          continue;
        }
      }
      if (this.atEnd()) this.fail();
      const target = this.parseTarget();
      if (!target) {
        t.cls = undefined;
        this.p = save;
        break;
      }
      e = { k: "conv", e, target };
      // `120 EUR in USD + 15%`: the sum carries on from the converted amount.
      if (this.operatorAhead()) {
        this.seed = e;
        e = this.parseBitOr();
      }
    }
    return e;
  }

  /** A converted value waiting to be the left-hand side of the operator that follows it. */
  private seed: Node | undefined;

  private operatorAhead(): boolean {
    const t = this.peek();
    if (t.t === "op") return t.s === "+" || t.s === "-" || t.s === "*" || t.s === "/";
    if (t.t !== "word" || this.kindOf(t.s)) return false;
    const lower = t.s.toLowerCase();
    if (lower === "multiplied" || lower === "divided") return this.isWord("by", 1);
    return lower === "plus" || lower === "minus" || lower === "times";
  }

  private parseTarget(): ConvTarget | undefined {
    const t = this.peek();
    if (this.isOp("%")) {
      this.next("keyword");
      return { fmt: "pct", text: "%" };
    }
    if (t.t === "cur") {
      const code = symbolCurrency(t.code!, this.env.settings);
      if (!code) return undefined;
      this.next("currency");
      return { units: [asUnit(currencyUnit(code)!)], text: t.s };
    }
    if (t.t !== "word") return undefined;
    const start = this.p;
    const lower = t.s.toLowerCase();
    if (this.kindOf(t.s)) return undefined;
    if (FORMATS[lower] && !(lower === "dec" && this.peek(1).t === "num")) {
      this.next("keyword");
      return { fmt: FORMATS[lower], text: t.s };
    }
    // A word may be a unit (`pt` = points), a zone (`PT` = Pacific) or both; keep what fits.
    const tryUnits = () =>
      lower === "in" ? (this.next("unit"), [unitOf(UNITS.INCH)]) : this.tryUnit(false);
    let units = tryUnits();
    const unitEnd = this.p;
    this.p = start;
    let zone = this.tryZone();
    const zoneEnd = this.p;
    this.p = start;
    if (!units && !zone) return undefined;
    if (units && zone && unitEnd !== zoneEnd) {
      if (unitEnd > zoneEnd) zone = undefined;
      else units = undefined;
    }
    // Re-run the reading that was kept so that its highlighting wins.
    if (zone) this.tryZone();
    if (units) {
      this.p = start;
      tryUnits();
    }
    this.p = Math.max(units ? unitEnd : 0, zone ? zoneEnd : 0);
    return {
      units,
      zone,
      text: this.toks
        .slice(start, this.p)
        .map((x) => x.s)
        .join(" "),
    };
  }

  private binary(next: () => Node, match: () => BinOp | undefined): Node {
    let a = next();
    for (;;) {
      const op = match();
      if (!op) return a;
      this.operators++;
      a = { k: "bin", op, a, b: next() };
    }
  }
  private matchOp(
    ops: Record<string, BinOp>,
    words: Record<string, BinOp> = {},
  ): BinOp | undefined {
    const t = this.peek();
    if (t.t === "op" && ops[t.s]) {
      this.next();
      return ops[t.s];
    }
    if (t.t === "word" && words[t.s.toLowerCase()] && !this.kindOf(t.s)) {
      this.next("operator");
      return words[t.s.toLowerCase()];
    }
    return undefined;
  }

  private parseBitOr = (): Node =>
    this.binary(this.parseBitXor, () => this.matchOp({ "|": "or" }, { or: "or" }));
  private parseBitXor = (): Node =>
    this.binary(this.parseBitAnd, () => this.matchOp({}, { xor: "xor" }));
  private parseBitAnd = (): Node =>
    this.binary(this.parseShift, () => this.matchOp({ "&": "and" }, { and: "and" }));
  private parseShift = (): Node =>
    this.binary(this.parseAdditive, () => this.matchOp({ "<<": "shl", ">>": "shr" }));

  private parseAdditive = (): Node => {
    let a = this.parseMultiplicative();
    for (;;) {
      const op = this.matchOp(
        { "+": "+", "-": "-" },
        { plus: "+", minus: "-", with: "+", without: "-" },
      );
      if (op) {
        this.operators++;
        a = { k: "bin", op, a, b: this.parseMultiplicative() };
      } else if (this.eatWord("ago")) {
        a = { k: "shift", dir: -1, amount: a, base: null };
      } else if (this.isWord(/^(from|after|before)$/)) {
        const dir = this.next("keyword").s.toLowerCase() === "before" ? -1 : 1;
        a = { k: "shift", dir, amount: a, base: this.parseMultiplicative() };
      } else return a;
    }
  };

  private parseMultiplicative = (): Node => {
    let a = this.parseImplicit();
    for (;;) {
      const t = this.peek();
      let op = this.matchOp({ "*": "*", "/": "/" }, { times: "*", per: "/", mod: "mod" });
      if (!op && t.t === "op" && t.s === "%" && t.sp) {
        // A spaced `%` between two operands is modulo: `10 % 3`.
        this.next();
        op = "mod";
      }
      if (!op && (this.isWord("multiplied") || this.isWord("divided")) && this.isWord("by", 1)) {
        op = this.word() === "multiplied" ? "*" : "/";
        this.take(2, "operator");
      }
      if (op) {
        this.operators++;
        a = { k: "bin", op, a, b: this.parseImplicit() };
        continue;
      }
      if (this.isWord("choose")) {
        this.next("operator");
        this.operators++;
        a = { k: "call", fn: "ncr", args: [a, this.parseImplicit()], user: false };
        continue;
      }
      const rel = this.word();
      if ((rel === "of" || rel === "on" || rel === "off") && !this.kindOf(t.s)) {
        this.next("keyword");
        // 20% of what is 30
        if (this.isWord("what")) {
          this.next("keyword");
          if (!this.eatWord("is")) this.fail();
          a = {
            k: "ratio",
            op: `${rel}what` as "ofwhat" | "onwhat" | "offwhat",
            a: this.parseAdditive(),
            b: a,
          };
        } else a = { k: "bin", op: rel, a, b: this.parseImplicit() };
        continue;
      }
      return a;
    }
  };

  /** Juxtaposition binds tighter than `*` and `/`: `1/2x` is `1/(2x)`. */
  private parseImplicit = (): Node => {
    let a = this.parseUnary();
    while (this.startsOperand(a)) a = { k: "adj", a, b: this.parsePower() };
    return a;
  };

  private startsOperand(left: Node): boolean {
    const t = this.peek();
    switch (t.t) {
      case "op":
        return t.s === "(" || t.s === "√";
      case "ticker":
      case "index":
        return true;
      case "num":
        // 5 ft 6 in · 1 h 30 min
        return endsWithQuantity(left);
      case "word":
        return !RESERVED.has(t.s.toLowerCase()) || this.kindOf(t.s) !== undefined;
      default:
        return false;
    }
  }

  private parseUnary = (): Node => {
    if (this.seed) {
      const seed = this.seed;
      this.seed = undefined;
      return seed;
    }
    if (this.eatOp("-")) return { k: "neg", e: this.parseUnary() };
    if (this.eatOp("+")) return this.parseUnary();
    if (this.isOp("~") || (this.isWord("not") && !this.kindOf(this.peek().s))) {
      this.next("operator");
      this.operators++;
      return { k: "bitnot", e: this.parseUnary() };
    }
    return this.parsePower();
  };

  private parsePower = (): Node => {
    const base = this.parsePostfix();
    if (this.isOp("^") || this.isOp("**")) {
      this.next();
      this.operators++;
      return { k: "bin", op: "^", a: base, b: this.parseUnary() };
    }
    // 2 to the power of 10 · 2 to the 10th power
    if (
      this.isWord("to") &&
      this.isWord("the", 1) &&
      this.isWord("power", 2) &&
      this.isWord("of", 3) &&
      !this.kindOf(this.peek(1).s)
    ) {
      this.take(4, "operator");
      this.operators++;
      return { k: "bin", op: "^", a: base, b: this.parseUnary() };
    }
    return base;
  };

  private parsePostfix(): Node {
    let e = this.parsePrimary();
    let hasUnit =
      e.k === "unit" || e.k === "date" || e.k === "time" || e.k === "now" || e.k === "at";
    for (;;) {
      const t = this.peek();
      if (t.t === "op") {
        if (t.s === "!") {
          this.next();
          this.operators++;
          e = { k: "fact", e };
        } else if (t.s === "%") {
          // `10 % 3` is modulo; `10%`, `10 % of 50` and `10 % + 2` are percentages.
          const after = this.peek(1);
          const operandAhead =
            after.t === "num" ||
            after.t === "cur" ||
            (after.t === "op" && after.s === "(") ||
            (after.t === "word" && !RESERVED.has(after.s.toLowerCase()));
          if (t.sp && after.sp && operandAhead) break;
          this.next("number");
          e = { k: "pct", e };
        } else if (t.s === "²" || t.s === "³") {
          this.next();
          e = { k: "bin", op: "^", a: e, b: { k: "num", v: d(t.s === "²" ? 2 : 3) } };
        } else if (t.s === "°" && !hasUnit) {
          this.next("unit");
          hasUnit = true;
          e = { k: "unit", e, cands: [unitOf(DEGREE)] };
        } else break;
      } else if (t.t === "word") {
        const lower = t.s.toLowerCase();
        if ((lower === "squared" || lower === "cubed") && !this.kindOf(t.s)) {
          this.next("operator");
          this.operators++;
          e = { k: "bin", op: "^", a: e, b: { k: "num", v: d(lower === "squared" ? 2 : 3) } };
          continue;
        }
        // `15 percent` is `15%`.
        if ((lower === "percent" || lower === "pct") && !hasUnit && !this.kindOf(t.s)) {
          this.next("number");
          e = { k: "pct", e };
          continue;
        }
        if (hasUnit) break;
        const cands = this.tryUnit(true);
        if (!cands) break;
        hasUnit = true;
        e = { k: "unit", e, cands };
      } else if (t.t === "cur" && !hasUnit && e.k === "num") {
        // 5€
        const code = symbolCurrency(t.code!, this.env.settings);
        if (!code) break;
        this.next("currency");
        hasUnit = true;
        e = { k: "unit", e, cands: [asUnit(currencyUnit(code)!)] };
      } else break;
    }
    return e;
  }

  // ── units ────────────────────────────────────────────────────────────────────────────────

  /** `in` after a value is the inch only when nothing convertible follows it. */
  private inchHere(): boolean {
    const n = this.peek(1);
    if (n.t === "eof") return true;
    if (n.t === "op") return n.s !== "(" && n.s !== "%";
    return n.t === "word" && CONVERT_WORD.test(n.s.toLowerCase());
  }

  private unitWord(): Unit[] | undefined {
    const t = this.peek();
    if (t.t !== "word" || this.kindOf(t.s)) return undefined;
    const lower = t.s.toLowerCase();
    if (RESERVED.has(lower) && lower !== "in") return undefined;
    if (FUNCTIONS[lower] && this.isOp("(", 1)) return undefined;
    if (isDollarWord(t.s)) {
      this.next("currency");
      return [asUnit(currencyUnit(dollarCurrency(this.env.settings))!)];
    }
    // A word in capitals is read as a unit only when it is an exact symbol (`MB`, `USD`) or a
    // whole unit word (`MILES`); otherwise `MS` and `MO` would be milliseconds and months
    // rather than tickers.
    const caps = /^[A-Z]{2,5}$/.test(t.s);
    const exact = caps ? lookupSymbol(t.s) : undefined;
    const hit = exact
      ? { units: exact, len: 1 }
      : caps && t.s.length < 4
        ? undefined
        : lookupUnitPhrase(this.wordsAhead(4));
    if (!hit) return undefined;
    this.take(hit.len, hit.units[0].parts[0].u.kind === "currency" ? "currency" : "unit");
    return this.unitPower(hit.units);
  }

  private unitPower(cands: Unit[]): Unit[] {
    if (this.isOp("²") || this.isOp("³")) {
      const n = this.next("unit").s === "²" ? 2 : 3;
      return cands.map((u) => powUnit(u, n));
    }
    if (this.isOp("^")) {
      const neg = this.isOp("-", 1) ? 1 : 0;
      const t = this.peek(1 + neg);
      if (t.t === "num" && !t.base && t.n!.isInteger() && t.n!.lte(9) && t.n!.gte(1)) {
        this.take(2 + neg, "unit");
        const n = t.n!.toNumber() * (neg ? -1 : 1);
        return cands.map((u) => powUnit(u, n));
      }
    }
    return cands;
  }

  /** A unit expression at the current word: `km`, `km/h`, `m/s^2`, `square feet`, `fl oz`. */
  private tryUnit(afterValue: boolean): Unit[] | undefined {
    if (this.isWord("in") && !(afterValue && this.inchHere())) return undefined;
    let cands = this.unitWord();
    if (!cands) return undefined;
    for (;;) {
      const div = this.isOp("/") || this.isWord("per");
      if (!div && !this.isOp("*")) break;
      const save = this.p;
      const opTok = this.next();
      if (this.isWord("in")) {
        this.p = save;
        break;
      }
      const rhs = this.unitWord();
      if (!rhs) {
        this.p = save;
        break;
      }
      opTok.cls = "unit";
      const sign = div ? -1 : 1;
      cands = cands.flatMap((a) => rhs.map((b) => mulUnits(a, b, sign))).slice(0, 6);
    }
    return cands;
  }

  // ── dates and zones ──────────────────────────────────────────────────────────────────────

  private tryZone(): ZoneRef | undefined {
    const words = this.wordsAhead(4);
    if (words.length === 0 || this.kindOf(words[0])) return undefined;
    let zone: ZoneRef | undefined;
    if (/^(utc|gmt)$/i.test(words[0])) {
      const sign = this.peek(1);
      const value = this.peek(2);
      if (
        sign.t === "op" &&
        (sign.s === "+" || sign.s === "-") &&
        (value.t === "num" || value.t === "time")
      ) {
        zone = fixedOffsetZone(words[0] + sign.s + value.s);
        if (zone) this.take(3, "date");
      }
    }
    if (!zone && /^(local|here)$/i.test(words[0])) {
      this.take(1, "date");
      zone = { id: "local", label: "" };
    }
    if (!zone) {
      const hit = lookupZone(words);
      if (!hit) return undefined;
      this.take(hit.len, "date");
      zone = hit.zone;
    }
    if (this.isWord("time")) this.next("date");
    return zone;
  }

  private parseTime(): Node {
    const t = this.next("date");
    return { k: "time", h: t.time!.h, m: t.time!.m, s: t.time!.s, zone: this.tryZone() };
  }

  /** An optional time of day after a date: `tomorrow 3pm`, `25 Dec at 15:00`. */
  private withTime(date: Node): Node {
    const save = this.p;
    this.eatWord("at");
    if (this.peek().t === "time") return { k: "at", date, time: this.parseTime() };
    this.p = save;
    return date;
  }

  private tryYear(): number | undefined {
    const o = this.isOp(",") ? 1 : 0;
    const t = this.peek(o);
    if (t.t !== "num" || !/^[12]\d{3}$/.test(t.s)) return undefined;
    this.take(o + 1, "date");
    return Number(t.s);
  }

  private skipOrdinal() {
    const t = this.peek();
    if (t.t === "word" && !t.sp && /^(st|nd|rd|th)$/i.test(t.s)) this.next("date");
  }

  /** `25 Dec`, `25th December 2026`. */
  private tryDayMonth(): Node | undefined {
    const t = this.peek();
    if (t.t !== "num" || t.base || !/^\d{1,2}$/.test(t.s)) return undefined;
    const day = Number(t.s);
    if (day < 1 || day > 31) return undefined;
    const ordinal = this.peek(1);
    const o = ordinal.t === "word" && !ordinal.sp && /^(st|nd|rd|th)$/i.test(ordinal.s) ? 2 : 1;
    const w = this.peek(o);
    const mo = w.t === "word" && !this.kindOf(w.s) ? monthNumber(w.s) : undefined;
    if (!mo) return undefined;
    this.take(o + 1, "date");
    return this.withTime({ k: "date", y: this.tryYear(), mo, d: day });
  }

  /** `Dec 25`, `December 25th, 2026`, `Dec 2026`. */
  private tryMonthDay(): Node | undefined {
    const mo = monthNumber(this.peek().s);
    const n = this.peek(1);
    if (!mo || n.t !== "num" || n.base) return undefined;
    if (/^[12]\d{3}$/.test(n.s)) {
      this.take(2, "date");
      return this.withTime({ k: "date", y: Number(n.s), mo, d: 1 });
    }
    if (!/^\d{1,2}$/.test(n.s) || Number(n.s) < 1 || Number(n.s) > 31) return undefined;
    this.take(2, "date");
    this.skipOrdinal();
    return this.withTime({ k: "date", y: this.tryYear(), mo, d: Number(n.s) });
  }

  // ── primaries ────────────────────────────────────────────────────────────────────────────

  private parseNumber(): Node {
    const t = this.next("number");
    let v = t.n!;
    for (;;) {
      const w = this.word();
      const scale = w ? SCALE_WORDS[w] : undefined;
      if (!scale || this.kindOf(this.peek().s)) break;
      this.next("number");
      v = v.times(scale);
    }
    return { k: "num", v, base: t.base };
  }

  private parseArgs(): Node[] {
    this.expectOp("(");
    const args: Node[] = [];
    if (this.eatOp(")")) return args;
    do args.push(this.parseExpr());
    while (this.eatOp(",") || this.eatOp(";"));
    this.expectOp(")");
    return args;
  }

  private parsePctChange(): Node {
    // (% | percent) change [from|between|of] A (to|and) B
    this.take(2, "keyword");
    this.eatWord(/^(from|between|of)$/);
    const a = this.parseAdditive();
    if (!this.eatWord(/^(to|and)$/) && !this.eatOp("->")) this.fail();
    this.operators++;
    return { k: "ratio", op: "pctchange", a, b: this.parseAdditive() };
  }

  private parsePrimary(): Node {
    const t = this.peek();
    switch (t.t) {
      case "num":
        return this.tryDayMonth() ?? this.parseNumber();
      case "cur": {
        const code = symbolCurrency(t.code!, this.env.settings);
        if (!code) this.fail();
        this.next("currency");
        const cands = [asUnit(currencyUnit(code)!)];
        if (this.peek().t === "num") return { k: "unit", e: this.parseNumber(), cands };
        if (this.isOp("-") && this.peek(1).t === "num") {
          this.next();
          return { k: "unit", e: { k: "neg", e: this.parseNumber() }, cands };
        }
        if (this.eatOp("(")) {
          const e = this.parseExpr();
          this.expectOp(")");
          return { k: "unit", e, cands };
        }
        if (this.atEnd()) this.fail();
        return { k: "unit", e: null, cands };
      }
      case "time":
        return this.parseTime();
      case "date": {
        this.next("date");
        return this.withTime({ k: "date", y: t.date!.y, mo: t.date!.mo, d: t.date!.d });
      }
      case "ticker":
        this.next("ticker");
        return { k: "live", kind: "stock", symbol: t.code!, explicit: true };
      case "index":
        if (IDENT.test(t.s) && this.kindOf(t.s) === "var") {
          this.next("variable");
          return { k: "name", name: t.s };
        }
        this.next("ticker");
        return { k: "live", kind: "index", symbol: t.code! };
      case "op":
        if (this.eatOp("(")) {
          const e = this.parseExpr();
          this.expectOp(")");
          return e;
        }
        if (t.s === "√") {
          this.next("function");
          this.operators++;
          return { k: "call", fn: "sqrt", args: [this.parsePower()], user: false };
        }
        if (t.s === "%" && this.isWord(/^(change|difference|increase|decrease)$/, 1))
          return this.parsePctChange();
        return this.fail();
      case "word":
        return this.parseWord();
      default:
        return this.fail();
    }
  }

  /**
   * `half of 250`, `a third of $90`, `three quarters of 2 hours`: a fraction of what follows,
   * read the same way as `20% of 150`.
   */
  private fractionOf(): Node | undefined {
    let at = 0;
    let count = 1;
    const first = this.word() ?? "";
    if (first === "a" || first === "one") at = 1;
    else if (COUNT_WORDS[first] !== undefined) {
      count = COUNT_WORDS[first];
      at = 1;
    }
    const part = this.isWord(/./, at) ? this.peek(at).s.toLowerCase() : "";
    const denominator = FRACTION_WORDS[part];
    if (!denominator || !this.isWord("of", at + 1)) return undefined;
    // `half` alone needs nothing before it; `third`, `quarter` and the rest need `a` or a count.
    if (at === 0 && part !== "half") return undefined;
    // Singular after one, plural after more: `a third`, `two thirds`.
    const plural = part.endsWith("s");
    if (count > 1 !== plural && part !== "half") return undefined;
    if (this.kindOf(this.peek(at).s)) return undefined;
    this.take(at + 2, "operator");
    this.operators++;
    const share: Node = {
      k: "bin",
      op: "/",
      a: { k: "num", v: d(count) },
      b: { k: "num", v: d(denominator) },
    };
    return { k: "bin", op: "*", a: share, b: this.parseImplicit() };
  }

  private parseWord(): Node {
    const t = this.peek();
    const raw = t.s;
    const lower = raw.toLowerCase();

    // 1. Names defined in the sheet win over everything built in.
    const kind = this.kindOf(raw);
    if (kind === "fn") {
      this.next("function");
      if (!this.isOp("("))
        this.fail(this.atEnd() ? undefined : `“${raw}” is a function: write ${raw}(…)`);
      return { k: "call", fn: raw, args: this.parseArgs(), user: true };
    }
    if (kind === "var") {
      this.next("variable");
      return { k: "name", name: raw };
    }

    // 2. Keywords.
    const fraction = this.fractionOf();
    if (fraction) return fraction;
    switch (lower) {
      // unix 1700000000 · timestamp 1700000000: the same as `1700000000 as date`.
      case "unix":
      case "timestamp":
        if (this.peek(1).t === "num") {
          this.next("keyword");
          return { k: "conv", e: this.parseNumber(), target: { fmt: FORMATS.date, text: "date" } };
        }
        break;
      case "today":
      case "now":
      case "tomorrow":
      case "yesterday":
        this.next("keyword");
        return this.withTime({ k: "now", kw: lower });
      case "noon":
      case "midday":
      case "midnight":
        this.next("date");
        return { k: "time", h: lower === "midnight" ? 0 : 12, m: 0, s: 0, zone: this.tryZone() };
      case "time":
        if (this.isWord(/^(until|till|since)$/, 1)) {
          this.next("keyword");
          const mode = this.next("keyword").s.toLowerCase() === "since" ? "since" : "until";
          return { k: "span", units: null, mode, a: this.parseAdditive() };
        }
        if (this.peek(1).t === "eof" || this.isWord(CONVERT_WORD, 1)) {
          this.next("keyword");
          return { k: "now", kw: "time" };
        }
        break;
      case "sum":
      case "total":
        if (!this.isOp("(", 1)) {
          this.next("keyword");
          return { k: "agg", fn: "sum" };
        }
        break;
      case "avg":
      case "average":
      case "mean":
        if (!this.isOp("(", 1)) {
          this.next("keyword");
          return { k: "agg", fn: "avg" };
        }
        break;
      case "count":
        if (!this.isOp("(", 1)) {
          this.next("keyword");
          return { k: "agg", fn: "count" };
        }
        break;
      case "prev":
      case "previous":
        this.next("keyword");
        return { k: "agg", fn: "prev" };
      case "next":
      case "last":
      case "this": {
        const w = this.word(1);
        const dow = w ? weekdayNumber(w) : undefined;
        if (dow !== undefined) {
          this.take(2, "date");
          return this.withTime({ k: "relday", which: lower, dow });
        }
        if (w === "week" || w === "month" || w === "year") {
          this.take(2, "date");
          return { k: "relspan", which: lower, span: w };
        }
        break;
      }
      case "in":
        // in 3 weeks
        this.next("keyword");
        return { k: "shift", dir: 1, amount: this.parseMultiplicative(), base: null };
      case "percent":
      case "percentage":
      case "pct":
        if (this.isWord(/^(change|difference|increase|decrease)$/, 1)) return this.parsePctChange();
        break;
      case "square":
      case "cube":
        if (this.isWord("root", 1)) {
          this.take(2, "function");
          this.eatWord("of");
          this.operators++;
          return {
            k: "call",
            fn: lower === "square" ? "sqrt" : "cbrt",
            args: [this.parseImplicit()],
            user: false,
          };
        }
        break;
    }

    // days until 25 Dec · weeks since 1 Jan · days between A and B
    if (this.isWord(/^(until|till|since|between)$/, 1)) {
      const units = lookupUnit(raw)?.filter(
        (u) => u.parts.length === 1 && u.parts[0].u.kind === "time",
      );
      if (units?.length) {
        this.next("unit");
        const kw = this.next("keyword").s.toLowerCase();
        const mode = kw === "till" ? "until" : (kw as "until" | "since" | "between");
        this.operators++;
        const a = this.parseAdditive();
        let b: Node | undefined;
        if (mode === "between") {
          if (!this.eatWord("and")) this.fail();
          b = this.parseAdditive();
        }
        return { k: "span", units, mode, a, b };
      }
    }

    const dow = lower.length >= 3 ? weekdayNumber(lower) : undefined;
    if (dow !== undefined) {
      this.next("date");
      return this.withTime({ k: "relday", which: "this", dow });
    }
    if (monthNumber(lower)) {
      const date = this.tryMonthDay();
      if (date) return date;
    }

    // 3. Built-in functions, with or without parentheses: sqrt(16), sin 30°.
    const fn = FUNCTIONS[lower];
    if (fn) {
      if (this.isOp("(", 1)) {
        this.next("function");
        const args = this.parseArgs();
        if (args.length < fn[0] || args.length > fn[1]) {
          const want =
            fn[0] === fn[1]
              ? `${fn[0]}`
              : fn[1] === Infinity
                ? `at least ${fn[0]}`
                : `${fn[0]}–${fn[1]}`;
          this.fail(`${lower}() takes ${want} argument${want === "1" ? "" : "s"}`);
        }
        this.operators++;
        return { k: "call", fn: lower, args, user: false };
      }
      const n = this.peek(1);
      const operandAhead =
        n.t === "num" ||
        n.t === "cur" ||
        (n.t === "op" && n.s === "√") ||
        (n.t === "word" && !RESERVED.has(n.s.toLowerCase()));
      if (fn[2] && operandAhead) {
        this.next("function");
        this.operators++;
        return { k: "call", fn: lower, args: [this.parseImplicit()], user: false };
      }
    }

    // 4. Constants.
    if (lower === "pi" || raw === "e" || lower === "phi" || lower === "tau") {
      this.next("number");
      return { k: "const", name: (raw === "e" ? "e" : lower) as "pi" | "e" | "phi" | "tau" };
    }

    // 5. The current time somewhere: `Tokyo time`.
    {
      const save = this.p;
      const zone = this.tryZone();
      if (zone && this.toks[this.p - 1].s.toLowerCase() === "time" && this.p - save >= 2) {
        return { k: "zonenow", zone };
      }
      for (let i = save; i < this.p; i++) this.toks[i].cls = undefined;
      this.p = save;
    }

    // 6. Units and currencies.
    const cands = this.tryUnit(false);
    if (cands) return { k: "unit", e: null, cands };

    // 7. Company names (`apple`, `home depot`) stand for the company's stock. Capitals that
    // look like a ticker are left to step 8, so `AMD` or `META` is read exactly as typed.
    if (!TICKER_WORD.test(raw)) {
      const words = this.wordsAhead(3).map((w) => w.toLowerCase());
      for (let n = words.length; n >= 1; n--) {
        const symbol = companySymbol(words.slice(0, n).join(" "));
        if (symbol) {
          this.take(n, "ticker");
          return { k: "live", kind: "stock", symbol, explicit: true };
        }
      }
    }

    // 8. Tickers: capitals only, so ordinary words are never sent to a price provider.
    if (TICKER_WORD.test(raw)) {
      this.next("ticker");
      return { k: "live", kind: "stock", symbol: raw };
    }

    // 9. Not known.
    this.next();
    this.unknown.push(raw);
    if (this.isOp("(") && !this.peek().sp)
      return { k: "call", fn: raw, args: this.parseArgs(), user: true };
    return { k: "name", name: raw };
  }
}

// ── lines ──────────────────────────────────────────────────────────────────────────────────

const LABEL = /^\s*[^:=]*?\p{L}[^:=]*?:(?=\s|$)/u;
const DEFAULT_CLASS: Partial<Record<Token["t"], HighlightClass>> = {
  num: "number",
  op: "operator",
  cur: "currency",
  time: "date",
  date: "date",
  ticker: "ticker",
  index: "ticker",
};

const letterWords = (toks: Token[]) =>
  toks.filter((t) => t.t === "word" && /^\p{L}{2,}$/u.test(t.s)).length;

function looksLikeLanguage(toks: Token[]): boolean {
  if (letterWords(toks) < 2) return false;
  const hasNumber = toks.some(
    (t) => t.t === "num" || t.t === "time" || t.t === "date" || t.t === "cur",
  );
  return hasNumber || /^(what|how|when|convert|whats)$/i.test(toks[0].s);
}

/** Parse one line of a sheet. Never throws. */
export function parseLine(src: string, env: ParseEnv): Parsed {
  const spans: Span[] = [];
  const done = (stmt: Stmt, names: string[] = [], language = false): Parsed => ({
    stmt,
    spans,
    names,
    language,
  });

  if (!src.trim()) return done({ s: "blank" });
  const lead = src.length - src.trimStart().length;
  if (src[lead] === "#") {
    spans.push({ from: lead, to: src.length, cls: "header" });
    return done({
      s: "header",
      text: src
        .slice(lead)
        .replace(/^#+\s*/, "")
        .trim(),
    });
  }

  let body = src;
  const comment = src.indexOf("//");
  if (comment >= 0) {
    spans.push({ from: comment, to: src.length, cls: "comment" });
    body = src.slice(0, comment);
    if (!body.trim()) return done({ s: "comment" });
  }
  let offset = 0;
  const label = LABEL.exec(body);
  if (label) {
    spans.push({ from: lead, to: label[0].length, cls: "label" });
    offset = label[0].length;
    body = body.slice(offset);
    if (!body.trim()) return done({ s: "text" });
  }

  const toks = lex(body, env.settings);
  const names = [
    ...new Set(
      toks.filter((t) => (t.t === "word" || t.t === "index") && IDENT.test(t.s)).map((t) => t.s),
    ),
  ];
  const parser = new Parser(toks, env);
  let stmt: Stmt;
  try {
    stmt = parser.parseStatement();
    if (parser.unknown.length && (stmt.s === "expr" || stmt.s === "assign")) {
      // One stray name in something that is clearly arithmetic is a mistake worth flagging;
      // several names with little arithmetic between them is just writing.
      const ops = parser.operators;
      const name = parser.unknown[0];
      stmt =
        ops >= 1 && parser.unknown.length <= ops
          ? { s: "invalid", message: `Unknown name “${name}”` }
          : { s: "text" };
    }
  } catch (err) {
    if (!(err instanceof ParseError)) throw err;
    const prose =
      parser.unknown.length > 0 ||
      toks.some(
        (t) =>
          t.t === "word" &&
          !t.cls &&
          IDENT.test(t.s) &&
          !env.kind(t.s) &&
          !RESERVED.has(t.s.toLowerCase()) &&
          !FUNCTIONS[t.s.toLowerCase()] &&
          !lookupUnit(t.s),
      );
    if (err.definite) stmt = { s: "invalid", message: err.message };
    else if (prose) stmt = { s: "text" };
    else if (err.atEnd) stmt = { s: "incomplete" };
    else stmt = { s: "invalid", message: err.message };
  }

  if (stmt.s === "text") return done(stmt, names, looksLikeLanguage(toks));
  for (const t of toks) {
    const cls = t.cls ?? DEFAULT_CLASS[t.t];
    if (cls) spans.push({ from: t.start + offset, to: t.end + offset, cls });
  }
  // A line that fails to parse but is plainly phrased in words (`40 hours at $28 per hour`)
  // is also worth offering to a translator.
  const worded = stmt.s === "invalid" && looksLikeLanguage(toks) && letterWords(toks) >= 3;
  return done(stmt, names, worded);
}
