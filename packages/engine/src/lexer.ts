import { d, type Dec } from "./decimal";
import { CURRENCY_SYMBOL_CHARS, PREFIXED_DOLLARS } from "./currency";
import { INDEX_PATTERN, indexFromAlias } from "./markets";
import type { HighlightClass } from "./types";

export type TokType =
  "num" | "word" | "op" | "cur" | "time" | "date" | "ticker" | "index" | "bad" | "eof";

export interface Token {
  t: TokType;
  /** Source text. */
  s: string;
  start: number;
  end: number;
  /** Whitespace before this token. */
  sp: boolean;
  n?: Dec;
  base?: 2 | 8 | 16;
  time?: { h: number; m: number; s: number };
  date?: { y: number; mo: number; d: number };
  /** Currency symbol, index id, or ticker symbol. */
  code?: string;
  cls?: HighlightClass;
}

export interface LexOptions {
  decimalSep: "." | ",";
  thousandsSep: string;
}

const SCALES: Record<string, string> = {
  k: "1e3",
  K: "1e3",
  M: "1e6",
  B: "1e9",
  bn: "1e9",
  T: "1e12",
};
const NOT_WORD = "(?![\\p{L}\\p{N}_])";

const RE = {
  space: /\s+/y,
  radix: /0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+/y,
  exponent: new RegExp(`[eE][+-]?\\d+${NOT_WORD}`, "uy"),
  scale: new RegExp(`(?:bn|[kKMBT])${NOT_WORD}`, "uy"),
  time12: new RegExp(
    `(\\d{1,2})(?::([0-5]\\d))?(?::([0-5]\\d))?\\s?([aApP])\\.?[mM]\\.?${NOT_WORD}`,
    "uy",
  ),
  time24: /([01]?\d|2[0-4]):([0-5]\d)(?::([0-5]\d))?(?![\d:])/y,
  isoDate: /(\d{4})-(\d{2})-(\d{2})(?!\d)/y,
  classTicker: new RegExp(`[A-Z]{1,5}\\.[A-Z]{1,2}${NOT_WORD}`, "uy"),
  word: /[\p{L}_][\p{L}\p{N}_]*/uy,
  degreeUnit: new RegExp(`[°º]\\s?([CFK])${NOT_WORD}`, "uy"),
  dollarTicker: /\$([A-Za-z][A-Za-z0-9]{0,9}(?:[.-][A-Za-z]{1,3})?)/y,
  prefixedDollar: new RegExp(
    `(?:${PREFIXED_DOLLARS.map((p) => p.replace("$", "\\$")).join("|")})(?=\\s?[\\d.(])`,
    "y",
  ),
};

const OPS = [
  "**",
  "<<",
  ">>",
  "->",
  "+",
  "-",
  "*",
  "/",
  "^",
  "(",
  ")",
  ",",
  ";",
  "=",
  "!",
  "%",
  "&",
  "|",
  "~",
  "<",
  ">",
  ":",
];
const OP_ALIASES: Record<string, string> = {
  "−": "-",
  "–": "-",
  "×": "*",
  "·": "*",
  "∙": "*",
  "⋅": "*",
  "÷": "/",
  "→": "->",
  "²": "²",
  "³": "³",
  "√": "√",
  "°": "°",
  º: "°",
};
const WORD_ALIASES: Record<string, string> = { π: "pi", φ: "phi", τ: "tau", "℃": "°C", "℉": "°F" };

const numberPatterns = new Map<string, { grouped?: RegExp; plain: RegExp }>();
function numberPattern(opts: LexOptions) {
  const key = opts.decimalSep + opts.thousandsSep;
  let p = numberPatterns.get(key);
  if (!p) {
    const esc = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const dec = esc(opts.decimalSep);
    const grp = opts.thousandsSep === " " ? "[ \\u00A0\\u202F]" : esc(opts.thousandsSep);
    p = {
      grouped: opts.thousandsSep
        ? new RegExp(`\\d{1,3}(?:${grp}\\d{3})+(?!\\d)(?:${dec}\\d+)?`, "y")
        : undefined,
      plain: new RegExp(`\\d+(?:_\\d+)*(?:${dec}\\d*)?|${dec}\\d+`, "y"),
    };
    numberPatterns.set(key, p);
  }
  return p;
}

/**
 * Index names of several words, or with digits, match in any case (`s&p 500`). A short code must
 * be in capitals (`DAX`, so that a variable `dax` is left alone) and `Dow` must be capitalised.
 */
function indexCaseOk(text: string): boolean {
  if (/[\s&/\d]/.test(text)) return true;
  if (text.toLowerCase() === "dow") return /^D/.test(text);
  return text.length >= 5 || text === text.toUpperCase();
}

/** Does the parenthesis opening at `open` contain a top-level comma followed by a space? */
function hasSpacedComma(src: string, open: number): boolean {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === "(") depth++;
    else if (c === ")") {
      if (--depth === 0) return false;
    } else if (c === "," && depth === 1 && /\s/.test(src[i + 1] ?? "")) return true;
  }
  return false;
}

/** Split one line into tokens. Never throws: unknown characters become `bad` tokens. */
export function lex(src: string, opts: LexOptions): Token[] {
  const tokens: Token[] = [];
  const numbers = numberPattern(opts);
  // For each open parenthesis: may `1,000` inside it be read as one grouped number?
  const groupStack: boolean[] = [];
  let i = 0;
  let sp = false;

  const at = (re: RegExp): RegExpExecArray | null => {
    re.lastIndex = i;
    return re.exec(src);
  };
  const push = (t: TokType, end: number, extra: Partial<Token> = {}): Token => {
    const tok: Token = { t, s: src.slice(i, end), start: i, end, sp, ...extra };
    tokens.push(tok);
    i = end;
    sp = false;
    return tok;
  };

  while (i < src.length) {
    let m = at(RE.space);
    if (m) {
      i += m[0].length;
      sp = true;
      continue;
    }
    const c = src[i];

    if (c >= "0" && c <= "9") {
      if ((m = at(RE.radix))) {
        const base = { x: 16, b: 2, o: 8 }[m[0][1].toLowerCase()] as 2 | 8 | 16;
        push("num", i + m[0].length, { n: d(BigInt(m[0]).toString()), base });
        continue;
      }
      if ((m = at(RE.isoDate))) {
        const [y, mo, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
        if (mo >= 1 && mo <= 12 && day >= 1 && day <= 31) {
          push("date", i + m[0].length, { date: { y, mo, d: day } });
          if (src[i] === "T" && /\d\d:\d\d/.test(src.slice(i + 1, i + 6))) i += 1;
          continue;
        }
      }
      if ((m = at(RE.time12))) {
        let h = Number(m[1]);
        if (h >= 1 && h <= 12) {
          const pm = m[4].toLowerCase() === "p";
          h = (h % 12) + (pm ? 12 : 0);
          push("time", i + m[0].length, {
            time: { h, m: Number(m[2] ?? 0), s: Number(m[3] ?? 0) },
          });
          continue;
        }
      }
      if ((m = at(RE.time24))) {
        push("time", i + m[0].length, {
          time: { h: Number(m[1]) % 24, m: Number(m[2]), s: Number(m[3] ?? 0) },
        });
        continue;
      }
    }

    const groupingOk = groupStack.length === 0 || groupStack[groupStack.length - 1];
    const dotStart = c === opts.decimalSep && /\d/.test(src[i + 1] ?? "");
    if ((c >= "0" && c <= "9") || dotStart) {
      m = (groupingOk && numbers.grouped && at(numbers.grouped)) || at(numbers.plain);
      if (m) {
        let end = i + m[0].length;
        let text = m[0].replace(/[_\s\u00A0\u202F]/g, "");
        if (opts.thousandsSep && opts.thousandsSep !== " ")
          text = text.split(opts.thousandsSep).join("");
        if (opts.decimalSep !== ".") text = text.replace(opts.decimalSep, ".");
        if (text.endsWith(".")) text = text.slice(0, -1);
        RE.exponent.lastIndex = end;
        const exp = RE.exponent.exec(src);
        if (exp) {
          text += exp[0];
          end += exp[0].length;
        }
        let n = d(text);
        RE.scale.lastIndex = end;
        const scale = RE.scale.exec(src);
        if (scale) {
          n = n.times(SCALES[scale[0]]);
          end += scale[0].length;
        }
        push("num", end, { n });
        continue;
      }
    }

    if ((m = at(RE.degreeUnit))) {
      push("word", i + m[0].length).s = `°${m[1]}`;
      continue;
    }
    if (WORD_ALIASES[c]) {
      push("word", i + 1).s = WORD_ALIASES[c];
      continue;
    }

    if (CURRENCY_SYMBOL_CHARS.includes(c)) {
      if (c === "$" && (m = at(RE.dollarTicker))) {
        push("ticker", i + m[0].length, { code: m[1].toUpperCase().replace("-", ".") });
        continue;
      }
      push("cur", i + 1, { code: c });
      continue;
    }
    if ((m = at(RE.prefixedDollar))) {
      push("cur", i + m[0].length, { code: m[0] });
      continue;
    }

    if (OP_ALIASES[c]) {
      push("op", i + 1).s = OP_ALIASES[c];
      continue;
    }

    if ((m = at(INDEX_PATTERN)) && indexCaseOk(m[0])) {
      const index = indexFromAlias(m[0]);
      if (index) {
        push("index", i + m[0].length, { code: index.id });
        continue;
      }
    }
    if ((m = at(RE.classTicker))) {
      push("word", i + m[0].length);
      continue;
    }
    if ((m = at(RE.word))) {
      push("word", i + m[0].length);
      continue;
    }

    const op = OP_ALIASES[c] ?? OPS.find((o) => src.startsWith(o, i));
    if (op) {
      const len = OP_ALIASES[c] ? 1 : op.length;
      if (op === "(") {
        const prev = tokens[tokens.length - 1];
        const isCall = prev?.t === "word" && !sp;
        groupStack.push(opts.thousandsSep !== "," || !isCall || hasSpacedComma(src, i));
      } else if (op === ")") groupStack.pop();
      // With a decimal comma, arguments are separated by semicolons only.
      push("op", i + len).s = op;
      continue;
    }

    push("bad", i + 1);
  }

  tokens.push({ t: "eof", s: "", start: src.length, end: src.length, sp });
  return tokens;
}
