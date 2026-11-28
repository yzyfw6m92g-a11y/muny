import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { currencyCatalog, FUNCTIONS, INDICES, unitCatalog, type SheetSymbol } from "@muny/engine";
import { tickerCandidates } from "../state/tickers";

// Autocomplete for variables, functions, units, currencies and market symbols.

const KEYWORDS: [string, string][] = [
  ["sum", "total of the block above"],
  ["total", "total of the block above"],
  ["average", "average of the block above"],
  ["prev", "the result above"],
  ["today", "today's date"],
  ["tomorrow", "tomorrow's date"],
  ["yesterday", "yesterday's date"],
  ["now", "date and time"],
  ["solve", "solve an equation"],
  ["days until", "days until a date"],
  ["days since", "days since a date"],
];

const FUNCTION_HINTS: Record<string, string> = {
  pmt: "pmt(amount, rate, term) · loan payment",
  fv: "fv(amount, rate, term) · future value",
  pv: "pv(amount, rate, term) · present value",
  compound: "compound(amount, rate, term) · compound interest",
  round: "round(x, places)",
  root: "root(x, n)",
  log: "log(x) or log(x, base)",
  min: "smallest of the values",
  max: "largest of the values",
  ncr: "nCr(n, r) · combinations",
  npr: "nPr(n, r) · permutations",
};

let builtins: Completion[] | undefined;

function staticCompletions(): Completion[] {
  if (builtins) return builtins;
  const out: Completion[] = [];
  for (const name of Object.keys(FUNCTIONS)) {
    out.push({
      label: name,
      apply: `${name}(`,
      type: "function",
      detail: FUNCTION_HINTS[name] ?? "function",
    });
  }
  for (const [label, detail] of KEYWORDS) out.push({ label, type: "keyword", detail });
  for (const [label, detail] of [
    ["pi", "3.14159…"],
    ["phi", "1.61803…"],
    ["tau", "6.28318…"],
  ]) {
    out.push({ label, type: "constant", detail });
  }
  const seen = new Set(out.map((c) => c.label));
  for (const { word, unit } of unitCatalog()) {
    // One- and two-letter symbols are quicker to type than to pick.
    if (word.length < 3 || seen.has(word)) continue;
    seen.add(word);
    const def = unit.parts[0].u;
    const kind = def.kind === "currency" ? "currency" : "unit";
    const symbol = unit.label ?? (unit.parts.length === 1 ? def.sym : "");
    out.push({ label: word, type: kind, detail: symbol && symbol !== word ? symbol : kind });
  }
  for (const c of currencyCatalog()) {
    out.push({ label: c.code, type: "currency", detail: c.name });
    // Typing the name offers the code too.
    out.push({
      label: c.name,
      displayLabel: c.code,
      apply: c.code,
      type: "currency",
      detail: c.name,
    });
  }
  for (const index of INDICES) out.push({ label: index.name, type: "ticker", detail: "index" });
  builtins = out;
  return out;
}

/** Tickers and company names that could match what was typed. */
function tickerCompletions(typed: string): Completion[] {
  const out: Completion[] = [];
  for (const [symbol, name] of tickerCandidates(typed)) {
    out.push({ label: symbol, type: "ticker", detail: name, boost: -1 });
    // Company names resolve to tickers: typing "nvid…" offers NVDA.
    out.push({
      label: name,
      displayLabel: symbol,
      apply: symbol,
      type: "ticker",
      detail: name,
      boost: -2,
    });
  }
  return out;
}

export function completionSource(symbols: () => SheetSymbol[]) {
  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    // Nothing to offer inside headers and comments.
    if (/^\s*#/.test(before) || before.includes("//")) return null;
    const word = context.matchBefore(/[\p{L}_][\p{L}\p{N}_&]*(?: [\p{L}\p{N}]*)?$/u);
    if (!word || (word.to - word.from < 2 && !context.explicit)) return null;
    // A phrase such as "days until" only when its first word is one that starts a phrase.
    let from = word.from;
    const space = word.text.indexOf(" ");
    // Or when it is the start of a name of several words the sheet defines (`kitchen ca`).
    const typed = word.text.toLowerCase();
    const ownPhrase =
      space >= 0 &&
      symbols().some((s) => s.name.includes(" ") && s.name.toLowerCase().startsWith(typed));
    if (
      space >= 0 &&
      !ownPhrase &&
      !/^(days|weeks|months|years|hours|nautical|light|square|cubic|fl|s&p|dow|hang|nasdaq|ftse|nikkei|euro|us|new|hong|swiss|pound)$/i.test(
        word.text.slice(0, space),
      )
    ) {
      from = word.from + space + 1;
      if (word.to - from < 2 && !context.explicit) return null;
    }
    const own: Completion[] = symbols().map((s) =>
      s.kind === "fn"
        ? { label: s.name, apply: `${s.name}(`, type: "function", detail: s.detail, boost: 50 }
        : { label: s.name, type: "variable", detail: s.detail, boost: 50 },
    );
    return {
      from,
      options: [
        ...own,
        ...staticCompletions(),
        ...tickerCompletions(word.text.slice(from - word.from)),
      ],
      validFor: /^[\p{L}\p{N}_& ]*$/u,
    };
  };
}
