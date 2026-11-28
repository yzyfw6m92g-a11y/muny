import type { Stmt } from "./ast";
import { d } from "./decimal";
import { toWall } from "./dates";
import { Evaluator, num, type EvalHost, type ScopeEntry } from "./eval";
import { formatValue } from "./format";
import { parseLine, RESERVED } from "./parser";
import { CalcError, Pending } from "./quantity";
import { solveGroup, type SolveLine } from "./solver";
import type { EvalEnv, LineResult, LiveRef, Quote, Span, Value } from "./types";

/** A definition whose value could not be computed; lines that read it inherit the reason. */
type BadEntry = { kind: "bad"; pending?: string[]; message?: string };

interface Slot {
  entry: ScopeEntry | BadEntry;
  version: number;
  live: LiveRef[];
  line: number;
}

/** A line's contribution to the block that `sum`, `avg` and `prev` look back over. */
interface BlockItem {
  value?: Value;
  pending?: string[];
  /** The line is invalid: totals that would include it fail instead of quietly leaving it out. */
  failed?: boolean;
  version: number;
  live: LiveRef[];
  /** Counted by `sum`: a number that is not itself derived from the block. */
  countable: boolean;
}

interface Deps {
  /** Version of every name the line mentions (0 when undefined). */
  names: Map<string, number>;
  live: Map<string, number>;
  prev?: number;
  block?: string;
  clock?: "minute" | "day";
  stamp?: number;
  /** Text of the neighbouring `solve` lines that form a system with this one. */
  group?: string;
}

interface Cached {
  text: string;
  deps: Deps;
  result: LineResult;
  def?: { name: string; entry: ScopeEntry | BadEntry; version: number };
  version: number;
  fingerprint: string;
  derived: boolean;
  pending?: string[];
  live: LiveRef[];
}

export interface SheetSymbol {
  name: string;
  kind: "var" | "fn";
  /** Zero-based line of the definition. */
  line: number;
  /** `f(x, y)` for functions, the value for variables. */
  detail: string;
}

export interface SheetResult {
  lines: LineResult[];
  /** Live keys that lines are still waiting for. */
  needed: string[];
  /** Every live key the sheet uses, for refreshing. */
  liveKeys: string[];
  symbols: SheetSymbol[];
  /** Lines recomputed in this pass; the rest came from the cache. */
  recomputed: number;
}

/** Significant digits shown on hover for a value worked out from live prices. */
const LIVE_DIGITS = 10;

const SOLVE_WORD = /solve/i;
const SOLVE_LINE = /^\s*(?:[^:=/]*?\p{L}[^:=/]*?:\s+)?solve\b/iu;

// ── names of several words ────────────────────────────────────────────────────────────────
//
// `kitchen cabinets = $4,500` defines one name. Each line is rewritten before it is parsed, so
// that a phrase defined on an earlier line reads as a single identifier (`kitchen_cabinets`).
// The rewrite keeps every character at its position, so highlighting lines up with the text.
// Such names match in any case: `Kitchen cabinets` at the start of a line is the same name.
// (One-word names stay case-sensitive, so that a capitalised word starting a sentence is prose.)

/** Two to six words, then `=`. */
const PHRASE_DEF = /^([ \t]*)(\p{L}[\p{L}\p{N}_]*(?:[ \t]+\p{L}[\p{L}\p{N}_]*){1,5})[ \t]*=(?!=)/u;
/** Words that start a sentence or a command rather than a name. */
const NOT_A_NAME_START = new Set(
  "solve what whats how let set define calculate compute calc evaluate if when where".split(" "),
);
/** Words that make the left of `=` a sentence (`note that a = b`) rather than a name. */
const SENTENCE_WORDS = new Set(
  "that which because therefore thus hence note assume suppose given means is are was were be".split(
    " ",
  ),
);

interface PhraseDef {
  from: number;
  to: number;
  name: string;
  display: string;
}

function phraseDefinition(line: string): PhraseDef | undefined {
  const m = PHRASE_DEF.exec(line);
  if (!m) return undefined;
  const words = m[2].split(/[ \t]+/);
  const first = words[0].toLowerCase();
  if (RESERVED.has(first) || NOT_A_NAME_START.has(first)) return undefined;
  if (words.some((w) => SENTENCE_WORDS.has(w.toLowerCase()))) return undefined;
  // `x y = 6` is two unknowns, not a name.
  if (words.every((w) => [...w].length === 1)) return undefined;
  const from = m[1].length;
  return { from, to: from + m[2].length, name: phraseName(m[2]), display: words.join(" ") };
}

/** The identifier a phrase is read as: `Kitchen  cabinets` → `kitchen_cabinets`. */
function phraseName(phrase: string): string {
  return phrase
    .trim()
    .split(/[ \t]+/)
    .join("_")
    .toLowerCase();
}

/** Replace `text` by `name`, padded with spaces to the same length. */
function padTo(name: string, length: number) {
  return name + " ".repeat(Math.max(0, length - name.length));
}

function phrasePattern(displays: Iterable<string>): RegExp {
  const alternatives = [...displays]
    .sort((a, b) => b.length - a.length)
    .map((p) =>
      p
        .split(" ")
        .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("[ \\t]+"),
    );
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives.join("|")})(?![\\p{L}\\p{N}_])`, "giu");
}

function usePhrases(text: string, pattern: RegExp | undefined): string {
  if (!pattern) return text;
  return text.replace(pattern, (m) => padTo(phraseName(m), m.length));
}

/**
 * The lines as the parser sees them, with phrases defined above each line joined into names,
 * plus what is needed to show those names as typed.
 */
function joinPhrases(lines: string[]) {
  const displays = new Map<string, string>();
  const before: (RegExp | undefined)[] = [];
  let pattern: RegExp | undefined;
  const texts = lines.map((line, i) => {
    before[i] = pattern;
    const def = phraseDefinition(line);
    if (!def) return usePhrases(line, pattern);
    const text =
      line.slice(0, def.from) +
      padTo(def.name, def.to - def.from) +
      usePhrases(line.slice(def.to), pattern);
    if (!displays.has(def.name)) {
      displays.set(def.name, def.display);
      pattern = phrasePattern(displays.values());
    }
    return text;
  });
  return { texts, displays, before };
}

/** A message about `kitchen_cabinets` reads better as one about “kitchen cabinets”. */
function showPhrases(message: string, displays: Map<string, string>): string {
  return message.replace(/“([^”]+)”/g, (all, name: string) =>
    displays.has(name) ? `“${displays.get(name)}”` : all,
  );
}

/**
 * A sheet of lines evaluated top to bottom. Results are cached per line together with the
 * versions of everything the line read, so an edit recomputes only the lines it can affect.
 */
export class Sheet {
  private cache = new Map<string, Cached[]>();
  /** Last pass's results by line number, for a line whose text was just edited. */
  private byIndex: Cached[] = [];
  private counter = 0;
  private settingsKey = "";

  evaluate(text: string, env: EvalEnv): SheetResult {
    return this.evaluateLines(text.split("\n"), env);
  }

  evaluateLines(lines: string[], env: EvalEnv): SheetResult {
    const settingsKey = `${JSON.stringify(env.settings)}${env.timeZone}#${env.epoch ?? 0}`;
    if (settingsKey !== this.settingsKey) {
      this.cache.clear();
      this.byIndex = [];
      this.settingsKey = settingsKey;
    }
    const previous = this.byIndex;
    const used = new Set<Cached>();
    const current: Cached[] = [];
    const pool = this.cache;
    const next = new Map<string, Cached[]>();
    const scope = new Map<string, Slot>();
    const wall = toWall(env.timeZone, env.now);
    const stamps = {
      minute: Math.floor(env.now / 60000),
      day: wall.y * 10000 + wall.mo * 100 + wall.d,
    };
    const state = { block: [] as BlockItem[], sig: "", prev: undefined as BlockItem | undefined };
    const needed = new Set<string>();
    const liveKeys = new Set<string>();
    const out: LineResult[] = [];
    let recomputed = 0;
    const written = lines;
    const phrases = joinPhrases(written);
    lines = phrases.texts;

    // Consecutive `solve` lines may form a system; each needs to know its neighbours.
    const groups = new Map<number, { start: number; end: number }>();
    const isSolve = (line: string) => SOLVE_WORD.test(line) && SOLVE_LINE.test(line);
    for (let i = 0; i < lines.length; i++) {
      if (!isSolve(lines[i])) continue;
      let end = i;
      while (end + 1 < lines.length && isSolve(lines[end + 1])) end++;
      if (end > i) for (let k = i; k <= end; k++) groups.set(k, { start: i, end });
      i = end;
    }

    for (let i = 0; i < lines.length; i++) {
      const text = lines[i];
      const group = groups.get(i);
      const groupText = group
        ? lines.slice(group.start, group.end + 1).join("\n") + `#${i - group.start}`
        : undefined;
      const candidates = pool.get(text);
      let hit: Cached | undefined;
      let stale: Cached | undefined;
      if (candidates) {
        const at = candidates.findIndex((c) => this.fresh(c, scope, state, env, stamps, groupText));
        if (at >= 0) hit = candidates.splice(at, 1)[0];
        else stale = candidates.shift();
      }
      // No line with this text before: it is probably the line at this position, retyped.
      if (
        !hit &&
        !stale &&
        previous[i] &&
        !used.has(previous[i]) &&
        !lines.includes(previous[i].text)
      ) {
        stale = previous[i];
      }
      if (stale) used.add(stale);
      if (!hit) {
        recomputed++;
        hit = this.compute(
          text,
          i,
          scope,
          state,
          env,
          stamps,
          stale,
          group ? { lines, ...group, text: groupText! } : undefined,
          { written: written[i], phrases: phrases.before[i] },
        );
        if (phrases.displays.size && hit.result.message)
          hit.result.message = showPhrases(hit.result.message, phrases.displays);
      }
      const list = next.get(text);
      if (list) list.push(hit);
      else next.set(text, [hit]);
      out.push(hit.result);
      used.add(hit);
      current.push(hit);

      for (const key of hit.deps.live.keys()) liveKeys.add(key);
      for (const key of hit.pending ?? []) needed.add(key);
      if (hit.def)
        scope.set(hit.def.name, {
          entry: hit.def.entry,
          version: hit.def.version,
          live: hit.live,
          line: i,
        });
      const r = hit.result;
      if (r.boundary) {
        state.block = [];
        state.sig = "";
        state.prev = undefined;
      } else if (r.kind === "value" || r.kind === "pending" || r.kind === "error") {
        const item: BlockItem = {
          value: r.value,
          pending: hit.pending,
          failed: r.kind === "error",
          version: hit.version,
          live: hit.live,
          countable:
            !hit.derived &&
            (r.kind !== "value" || (r.value !== undefined && r.value.kind !== "date")),
        };
        if (r.value || hit.pending || item.failed) {
          state.block.push(item);
          state.sig += `,${hit.version}`;
          state.prev = item;
        }
      }
    }
    this.cache = next;
    this.byIndex = current;

    // Only autocomplete reads the symbol list, so it is built on demand.
    let symbols: SheetSymbol[] | undefined;
    const buildSymbols = (): SheetSymbol[] => {
      const list: SheetSymbol[] = [];
      for (const [name, slot] of scope) {
        if (slot.entry.kind === "fn") {
          const detail = `${name}(${slot.entry.fn.params.join(", ")})`;
          list.push({ name, kind: "fn", line: slot.line, detail });
        } else {
          const detail = slot.entry.kind === "var" ? formatValue(slot.entry.value, env).text : "";
          list.push({
            name: phrases.displays.get(name) ?? name,
            kind: "var",
            line: slot.line,
            detail,
          });
        }
      }
      return list;
    };
    return {
      lines: out,
      needed: [...needed],
      liveKeys: [...liveKeys],
      get symbols() {
        return (symbols ??= buildSymbols());
      },
      recomputed,
    };
  }

  private fresh(
    c: Cached,
    scope: Map<string, Slot>,
    state: { sig: string; prev?: BlockItem },
    env: EvalEnv,
    stamps: { minute: number; day: number },
    groupText: string | undefined,
  ): boolean {
    const deps = c.deps;
    if (deps.group !== groupText) return false;
    if (deps.prev !== undefined && deps.prev !== (state.prev?.version ?? 0)) return false;
    if (deps.block !== undefined && deps.block !== state.sig) return false;
    if (deps.clock && deps.stamp !== stamps[deps.clock]) return false;
    for (const [name, version] of deps.names)
      if ((scope.get(name)?.version ?? 0) !== version) return false;
    for (const [key, version] of deps.live) if (env.prices.version(key) !== version) return false;
    return true;
  }

  private compute(
    text: string,
    index: number,
    scope: Map<string, Slot>,
    state: { block: BlockItem[]; sig: string; prev?: BlockItem },
    env: EvalEnv,
    stamps: { minute: number; day: number },
    stale: Cached | undefined,
    group: { lines: string[]; start: number; end: number; text: string } | undefined,
    source: { written: string; phrases: RegExp | undefined },
  ): Cached {
    const deps: Deps = { names: new Map(), live: new Map(), group: group?.text };
    const live = new Map<string, Quote>();
    let derived = false;
    let needsSource = false;
    /** The line failed only because a price could not be had right now. */
    let waitingOnData = false;
    const versionOf = (name: string) => scope.get(name)?.version ?? 0;
    const kind = (name: string) => {
      deps.names.set(name, versionOf(name));
      const entry = scope.get(name)?.entry;
      return !entry ? undefined : entry.kind === "fn" ? "fn" : "var";
    };
    const written = parseLine(text, { settings: env.settings, kind });
    // Plain language the parser could not read may have been translated into an expression
    // (LLM assist). Only a calculation may stand in for the line — never a definition, which
    // would change what other lines mean.
    let parsed = written;
    let reading: string | undefined;
    if ((written.stmt.s === "text" || written.stmt.s === "invalid") && written.language) {
      // The host knows the line as the user wrote it; names of several words in the answer are
      // joined the same way as in the sheet.
      const expression = env.translate?.(source.written)?.trim();
      const read = expression
        ? parseLine(usePhrases(expression, source.phrases), { settings: env.settings, kind })
        : undefined;
      if (read && (read.stmt.s === "expr" || read.stmt.s === "solve")) {
        parsed = { ...read, spans: written.spans };
        reading = expression;
      }
    }
    for (const name of parsed.names) deps.names.set(name, versionOf(name));

    const host: EvalHost = {
      env,
      lookup: (name) => {
        const slot = scope.get(name);
        deps.names.set(name, slot?.version ?? 0);
        if (!slot) return undefined;
        for (const ref of slot.live) live.set(ref.key, ref.quote);
        if (slot.entry.kind === "bad") {
          if (slot.entry.pending) throw new Pending(slot.entry.pending);
          throw new CalcError(`“${name}” has no value (${slot.entry.message})`);
        }
        return slot.entry;
      },
      aggregate: (fn) => {
        derived = true;
        const take = (item: BlockItem): Value => {
          for (const ref of item.live) live.set(ref.key, ref.quote);
          if (item.failed) throw new CalcError("A line above could not be calculated");
          if (!item.value) throw new Pending(item.pending ?? []);
          return item.value;
        };
        if (fn === "prev") {
          deps.prev = state.prev?.version ?? 0;
          if (!state.prev) throw new CalcError("There is no result above to refer to");
          return take(state.prev);
        }
        deps.block = state.sig;
        const items = state.block.filter((item) => item.countable);
        if (fn === "count") return num(d(items.length));
        if (items.length === 0) throw new CalcError("There is nothing above to add up");
        const values = items.map(take);
        const sum = values.reduce((acc, v) => evaluator.add(acc, v, 1));
        return fn === "avg" ? evaluator.div(sum, num(d(values.length))) : sum;
      },
      clock: (granularity) => {
        if (granularity === "minute" || !deps.clock) deps.clock = granularity;
        deps.stamp = stamps[deps.clock!];
      },
      quote: (key) => {
        deps.live.set(key, env.prices.version(key));
        const q = env.prices.get(key);
        if (!q) throw new Pending([key]);
        if ("error" in q) {
          const symbol = key.slice(key.indexOf(":") + 1);
          const err = new CalcError(
            q.error === "not_found"
              ? `No price found for ${symbol}`
              : q.error === "no_source"
                ? "Stock and index prices are switched off — turn them on in Settings"
                : `No price for ${symbol} yet — its source could not be reached`,
          );
          err.notFound = q.error === "not_found";
          if (q.error === "no_source") needsSource = true;
          if (q.error !== "not_found") waitingOnData = true;
          throw err;
        }
        live.set(key, q);
        return q;
      },
    };
    const evaluator = new Evaluator(host);

    const stmt: Stmt = parsed.stmt;
    const spans: Span[] = parsed.spans;
    let result: LineResult;
    let def: Cached["def"];
    let pending: string[] | undefined;
    let defName: string | undefined;
    const refs = (): LiveRef[] => [...live].map(([key, quote]) => ({ key, quote }));
    const shown = (value: Value, approx = false): LineResult => {
      const list = refs();
      const f = formatValue(value, env, list.length ? LIVE_DIGITS : undefined);
      return {
        kind: "value",
        text: f.text,
        full: f.full,
        value,
        spans,
        ...(approx ? { approx } : {}),
        ...(list.length ? { live: list, stale: list.some((r) => r.quote.stale === true) } : {}),
      };
    };

    try {
      switch (stmt.s) {
        case "blank":
        case "header":
          result = { kind: "empty", spans, boundary: true };
          break;
        case "comment":
        case "incomplete":
          result = { kind: "empty", spans };
          break;
        case "text":
          result = { kind: "empty", spans, ...(parsed.language ? { language: true } : {}) };
          break;
        case "invalid":
          result = {
            kind: "error",
            message: stmt.message,
            spans,
            ...(parsed.language ? { language: true } : {}),
          };
          break;
        case "expr": {
          // A unit on its own (`km`) is a word, not a calculation.
          if (stmt.e.k === "unit" && stmt.e.e === null) {
            result = { kind: "empty", spans };
            break;
          }
          result = shown(evaluator.eval(stmt.e));
          break;
        }
        case "assign": {
          defName = stmt.name;
          const value = evaluator.eval(stmt.e);
          result = { ...shown(value), defines: stmt.name };
          def = { name: stmt.name, entry: { kind: "var", value }, version: 0 };
          break;
        }
        case "fndef":
          result = { kind: "empty", spans, defines: stmt.name };
          def = {
            name: stmt.name,
            entry: { kind: "fn", fn: { params: stmt.params, body: stmt.body } },
            version: ++this.counter,
          };
          break;
        case "solve": {
          derived = true;
          const peers: SolveLine[] = [];
          if (group) {
            for (let k = group.start; k <= group.end; k++) {
              if (k === index) peers.push({ stmt, self: true });
              else {
                const other = parseLine(group.lines[k], { settings: env.settings, kind }).stmt;
                if (other.s === "solve") peers.push({ stmt: other, self: false });
              }
            }
          } else peers.push({ stmt, self: true });
          const solved = solveGroup(peers, evaluator, host);
          result = solved.text
            ? {
                kind: "value",
                text: solved.text,
                full: solved.full,
                spans,
                ...(solved.approx ? { approx: true } : {}),
              }
            : { kind: "empty", spans, note: solved.note };
          break;
        }
      }
    } catch (err) {
      if (err instanceof Pending) {
        pending = err.keys;
        result = { kind: "pending", message: "Waiting for live prices…", spans };
        if (defName) def = { name: defName, entry: { kind: "bad", pending }, version: 0 };
      } else if (err instanceof CalcError) {
        // A lone word in capitals is only a ticker if a market knows it: `TODO` is just a word.
        // (`$TODO` says "ticker" outright and is always answered.)
        const bare =
          stmt.s === "expr" && stmt.e.k === "live" && stmt.e.kind === "stock" && !stmt.e.explicit
            ? stmt.e.symbol
            : undefined;
        const justAWord =
          bare !== undefined &&
          (err.notFound || (needsSource && env.isKnownTicker?.(bare) === false));
        result = justAWord
          ? { kind: "empty", spans }
          : { kind: "error", message: err.message, spans, ...(needsSource ? { needsSource } : {}) };
        if (defName)
          def = { name: defName, entry: { kind: "bad", message: err.message }, version: 0 };
      } else throw err;
    }

    if (reading !== undefined) {
      // A translation that does not calculate is no translation: the line shows nothing, as
      // it would have without one. (Waiting for a price is different: that will resolve.)
      const usable =
        result.kind === "value" ||
        result.kind === "pending" ||
        (result.kind === "error" && waitingOnData);
      if (usable) result = { ...result, reading };
      else if (written.stmt.s === "invalid")
        result = { kind: "error", message: written.stmt.message, spans, language: true };
      else result = { kind: "empty", spans, language: true };
    }

    // Keep the old version when the outcome is unchanged, so lines below stay cached.
    // The quotes behind a result are part of its identity: when one turns stale or is
    // refreshed, lines that read this one through `prev`, `sum` or a variable must follow.
    const quoted = refs()
      .map((ref) => `${ref.key}@${ref.quote.ts}${ref.quote.stale ? "!" : ""}`)
      .join(",");
    const fingerprint = `${result.kind}|${result.text ?? ""}|${result.full ?? ""}|${result.message ?? ""}|${result.reading ?? ""}|${quoted}`;
    const same = stale !== undefined && stale.fingerprint === fingerprint;
    const version = same ? stale.version : ++this.counter;
    if (derived && result.kind === "value") result.derived = true;
    if (def && def.version === 0)
      def.version = same && stale.def ? stale.def.version : ++this.counter;
    return { text, deps, result, def, version, fingerprint, derived, pending, live: refs() };
  }
}

/** Evaluate a whole sheet once, without keeping a cache. */
export function evaluateSheet(text: string, env: EvalEnv): SheetResult {
  return new Sheet().evaluate(text, env);
}

/** Add up (or average) results, e.g. for the footer total of a selection. */
export function totalOf(
  values: Value[],
  env: EvalEnv,
  mode: "sum" | "avg" = "sum",
): LineResult | undefined {
  const live = new Map<string, Quote>();
  const host: EvalHost = {
    env,
    lookup: () => undefined,
    aggregate: () => {
      throw new CalcError("Not available here");
    },
    clock: () => {},
    quote: (key) => {
      const q = env.prices.get(key);
      if (!q || "error" in q) throw new Pending([key]);
      live.set(key, q);
      return q;
    },
  };
  const evaluator = new Evaluator(host);
  const numbers: Value[] = values.filter((v) => v.kind !== "date");
  if (numbers.length === 0) return undefined;
  try {
    let total = numbers.reduce((acc, v) => evaluator.add(acc, v, 1));
    if (mode === "avg") total = evaluator.div(total, num(d(numbers.length)));
    const f = formatValue(total, env);
    return { kind: "value", text: f.text, full: f.full, value: total, spans: [] };
  } catch (err) {
    if (err instanceof Pending || err instanceof CalcError) return undefined;
    throw err;
  }
}
