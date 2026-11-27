import { d, type Dec } from "./decimal";
import { lex } from "./lexer";
import type { EngineSettings } from "./types";

// Guardrail for LLM assist. A model may turn a line of plain language into an expression, but
// the numbers in that expression have to be the user's own: a translation that brings in a
// number of its own — a price, a rate, a "fact" — is thrown away before it is ever shown.

/** Number words, and the values they stand for. */
const WORDS: Record<string, number[]> = {
  zero: [0],
  a: [1],
  an: [1],
  one: [1],
  once: [1],
  single: [1],
  two: [2],
  twice: [2],
  double: [2],
  both: [2],
  couple: [2],
  pair: [2],
  half: [0.5, 2],
  halves: [0.5, 2],
  halved: [0.5, 2],
  squared: [2],
  square: [2],
  three: [3],
  third: [3],
  thirds: [3],
  triple: [3],
  thrice: [3],
  cubed: [3],
  cube: [3],
  four: [4],
  fourth: [4],
  fourths: [4],
  quarter: [0.25, 4],
  quarters: [0.25, 4],
  quadruple: [4],
  five: [5],
  fifth: [5],
  fifths: [5],
  six: [6],
  sixth: [6],
  seven: [7],
  seventh: [7],
  eight: [8],
  eighth: [8],
  nine: [9],
  ninth: [9],
  ten: [10],
  tenth: [10],
  eleven: [11],
  twelve: [12],
  dozen: [12],
  thirteen: [13],
  fourteen: [14],
  fifteen: [15],
  sixteen: [16],
  seventeen: [17],
  eighteen: [18],
  nineteen: [19],
  twenty: [20],
  thirty: [30],
  forty: [40],
  fifty: [50],
  sixty: [60],
  seventy: [70],
  eighty: [80],
  ninety: [90],
  hundred: [100],
  hundredth: [100],
  thousand: [1000],
  thousandth: [1000],
  million: [1e6],
  billion: [1e9],
  trillion: [1e12],
};

const SCALE_WORDS: Record<string, number> = {
  hundred: 100,
  thousand: 1000,
  k: 1000,
  million: 1e6,
  m: 1e6,
  mil: 1e6,
  billion: 1e9,
  bn: 1e9,
  trillion: 1e12,
  lakh: 1e5,
  lakhs: 1e5,
  crore: 1e7,
  crores: 1e7,
  dozen: 12,
};

/** `twenty five` → 25, `three hundred and fifty` → 350: the value of a run of number words. */
function spelledOut(words: string[]): number[] {
  const out: number[] = [];
  let total = 0;
  let current = 0;
  let open = false;
  const close = () => {
    if (open) out.push(total + current);
    total = 0;
    current = 0;
    open = false;
  };
  for (const raw of words) {
    const w = raw.toLowerCase();
    const unit = WORDS[w]?.[0];
    const isCount = unit !== undefined && Number.isInteger(unit) && /^[a-z]+$/.test(w);
    if (w === "and" && open) continue;
    if (!isCount || ["a", "an", "once", "twice", "both", "couple", "pair"].includes(w)) {
      close();
      continue;
    }
    if (unit >= 1000) {
      total += (current || 1) * unit;
      current = 0;
    } else if (unit === 100) current = (current || 1) * 100;
    else current += unit;
    open = true;
  }
  close();
  return out;
}

/**
 * Every number a text mentions. With `words`, numbers written out count too (`three`, `half`,
 * `a dozen`), as do the parts of a scaled amount (`3 million` is 3 and 3,000,000).
 */
export function numbersIn(text: string, settings: EngineSettings, words = false): Dec[] {
  const out: Dec[] = [];
  const toks = lex(text, settings);
  const run: string[] = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.t === "num" && t.n) {
      out.push(t.n);
      // `400k` reads as 400,000; the 400 is the user's number as well.
      const mantissa = /^[\d.,_\s\u00A0\u202F']+/.exec(t.s)?.[0];
      if (words && mantissa && mantissa !== t.s) {
        const again = lex(mantissa, settings)[0];
        if (again?.t === "num" && again.n) out.push(again.n);
      }
      const next = toks[i + 1];
      const scale = next?.t === "word" ? SCALE_WORDS[next.s.toLowerCase()] : undefined;
      if (words && scale) out.push(t.n.times(scale));
    } else if (t.t === "time" || t.t === "date") {
      for (const digits of t.s.match(/\d+/g) ?? []) out.push(d(digits));
    }
    if (words) {
      if (t.t === "word") {
        run.push(t.s);
        for (const value of WORDS[t.s.toLowerCase()] ?? []) out.push(d(value));
      } else if (!(t.t === "op" && t.s === "-")) run.push("|");
    }
  }
  if (words) for (const value of spelledOut(run)) out.push(d(value));
  return out;
}

/**
 * True when every number in `expression` is one the user wrote in `line`, in figures or in
 * words. This is what keeps a translation from inventing a price, a rate or a fact.
 */
export function usesOnlyNumbersFrom(
  line: string,
  expression: string,
  settings: EngineSettings,
): boolean {
  const allowed = numbersIn(line, settings, true);
  return numbersIn(expression, settings).every((n) => allowed.some((a) => a.eq(n)));
}
