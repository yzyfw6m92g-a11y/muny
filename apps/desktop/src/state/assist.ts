import { signal } from "@preact/signals";
import { usesOnlyNumbersFrom, type SheetResult } from "@muny/engine";
import { backend } from "../backend";
import { settings } from "./settings";
import { showToast } from "./ui";

// LLM assist, UI side. A line the calculator could not read, and that looks like language, is
// sent to a model that answers with an expression in the app's own syntax. The engine then
// calculates that expression, so the number on screen is never the model's.
//
// What happens here: deciding which lines to ask about and when (after typing pauses), asking
// about a few at a time, dropping a request when its line changes, remembering every answer,
// and refusing any answer that contains a number the user did not write.

/** Typing must pause this long before anything is sent. */
const IDLE_MS = 700;
/** Requests in flight at once. */
const MAX_ACTIVE = 2;
/** Most requests started in any minute, so that pasting an essay cannot run up a bill. */
const MAX_PER_MINUTE = 20;
/** Longer lines are prose, not a calculation someone typed. */
const MAX_LINE = 300;

type Entry =
  | { state: "waiting"; id: number; scope: string }
  | { state: "read"; expression: string; note: string; scope: string }
  /** The model, or the number check, said no. */
  | { state: "none"; scope: string }
  /** Something went wrong; worth another try after `until`. */
  | { state: "later"; until: number; scope: string };

/** Everything learned this session, by line text. */
const entries = new Map<string, Entry>();

/** Bumped when a reading arrives or goes away: the sheet must be calculated again. */
export const assistTick = signal(0);
/** Bumped when only the "reading…" markers change: the sheet must be redrawn. */
export const assistMarks = signal(0);
/** Whether an Anthropic API key is saved. */
export const hasKey = signal(false);
/** Whether the built-in model is downloaded. */
export const localReady = signal(false);

/** Look again at what can translate: the saved key and the built-in model. */
export async function refreshKey() {
  const [key, local] = await Promise.all([
    backend.hasSecret("anthropic").catch(() => false),
    backend
      .localAiStatus()
      .then((s) => s.ready)
      .catch(() => false),
  ]);
  hasKey.value = key;
  localReady.value = local;
}

/** Whatever is chosen in Settings can translate right now. Otherwise nothing is ever sent. */
const enabled = () => {
  const s = settings.value;
  if (!s.llmEnabled) return false;
  switch (s.llmProvider) {
    case "builtin":
      return localReady.value;
    case "server":
      return Boolean(s.llmServerUrl.trim() && s.llmServerModel.trim());
    default:
      return hasKey.value;
  }
};

/** The expression a line has been read as, for the engine. */
export function readingOf(line: string): string | undefined {
  if (!enabled()) return undefined;
  const entry = entries.get(line.trim());
  return entry?.state === "read" ? entry.expression : undefined;
}

/** What to say about a line beside it: the model's short note, or that an answer is on its way. */
export function assistNote(line: string): { waiting: boolean; note?: string } {
  const entry = entries.get(line.trim());
  return {
    waiting: entry?.state === "waiting",
    note: entry?.state === "read" ? entry.note : undefined,
  };
}

let nextId = 1;
let lastEdit = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let pending: { lines: string[]; scope: () => Scope } | undefined;
const started: number[] = [];
let warnedAboutKey = false;

interface Scope {
  key: string;
  variables: string[];
  functions: string[];
}

/**
 * The names one line could be talking about. A name goes with the line only when the line
 * mentions it, or a word of it (`deposit` for `security deposit`): fewer names to choose from
 * keeps a small model from picking the wrong one, and sends less.
 */
function scopeFor(line: string, scope: Scope): Scope {
  const words: string[] = line.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
  const mentioned = (name: string) => {
    const parts = name
      .toLowerCase()
      .split(/[\s_]+/)
      .filter(Boolean);
    return (
      words.includes(name.toLowerCase()) ||
      parts.some((part) => part.length >= 3 && words.some((word) => word.startsWith(part)))
    );
  };
  const variables = scope.variables.filter(mentioned);
  const functions = scope.functions.filter((f) => mentioned(f.replace(/\(.*$/, "")));
  return { key: [...variables, "|", ...functions].join(","), variables, functions };
}

function scopeOf(results: SheetResult): Scope {
  const variables: string[] = [];
  const functions: string[] = [];
  for (const symbol of results.symbols) {
    if (symbol.kind === "fn") functions.push(symbol.detail);
    else variables.push(symbol.name);
  }
  return { key: [...variables, "|", ...functions].join(","), variables, functions };
}

/** The user typed: wait for a pause before sending anything. */
export function noteEdit() {
  lastEdit = Date.now();
}

/**
 * Look over a freshly calculated sheet: forget requests whose lines are gone, and queue the
 * lines that still need reading. `first` is the line the cursor is on; it is asked about first.
 */
export function considerSheet(results: SheetResult, lines: string[], first: number) {
  const present = new Set(lines.map((line) => line.trim()));
  let marksChanged = false;
  for (const [text, entry] of entries) {
    if (entry.state === "waiting" && (!present.has(text) || !enabled())) {
      backend.cancelTranslate(entry.id);
      entries.delete(text);
      marksChanged = true;
    }
  }
  if (marksChanged) assistMarks.value++;
  if (!enabled()) {
    pending = undefined;
    return;
  }

  const wanted: string[] = [];
  const consider = (index: number) => {
    const result = results.lines[index];
    if (!result?.language || result.reading !== undefined) return;
    const text = lines[index].trim();
    if (text && text.length <= MAX_LINE && !wanted.includes(text)) wanted.push(text);
  };
  consider(first);
  results.lines.forEach((_, index) => consider(index));
  if (wanted.length === 0) {
    pending = undefined;
    return;
  }
  pending = { lines: wanted, scope: () => scopeOf(results) };
  clearTimeout(timer);
  timer = setTimeout(flush, Math.max(0, lastEdit + IDLE_MS - Date.now()));
}

function flush() {
  const work = pending;
  if (!work || !enabled()) return;
  if (Date.now() - lastEdit < IDLE_MS) {
    timer = setTimeout(flush, lastEdit + IDLE_MS - Date.now());
    return;
  }
  const now = Date.now();
  while (started.length && started[0] < now - 60_000) started.shift();
  const scope = work.scope();
  let active = [...entries.values()].filter((e) => e.state === "waiting").length;
  let retryAt = Infinity;

  for (const line of work.lines) {
    if (active >= MAX_ACTIVE) break;
    const names = scopeFor(line, scope);
    const entry = entries.get(line);
    if (entry) {
      if (entry.state === "waiting") continue;
      if (entry.state === "later" && entry.until > now) {
        retryAt = Math.min(retryAt, entry.until);
        continue;
      }
      // A "no" stands until the names on the sheet change: a new variable may be what the
      // line was talking about. A reading that no longer calculates is asked about again
      // for the same reason.
      if (entry.state !== "later" && entry.scope === names.key) continue;
    }
    if (started.length >= MAX_PER_MINUTE) {
      retryAt = Math.min(retryAt, started[0] + 60_000);
      break;
    }
    started.push(now);
    active++;
    void ask(line, names);
  }
  if (retryAt !== Infinity) {
    clearTimeout(timer);
    timer = setTimeout(flush, Math.max(250, retryAt - Date.now()));
  }
}

async function ask(line: string, scope: Scope) {
  const id = nextId++;
  entries.set(line, { state: "waiting", id, scope: scope.key });
  assistMarks.value++;
  const result = await backend
    .translate({
      id,
      line,
      variables: scope.variables,
      functions: scope.functions,
      provider: settings.value.llmProvider,
      // The built-in AI has one model; the app picks it.
      model:
        settings.value.llmProvider === "server"
          ? settings.value.llmServerModel
          : settings.value.llmProvider === "anthropic"
            ? settings.value.llmModel
            : "",
      endpoint: settings.value.llmProvider === "server" ? settings.value.llmServerUrl : undefined,
    })
    .catch(() => ({ ok: false as const, reason: "error" as const }));

  // The line was edited, or asked about again, while this was in flight.
  const current = entries.get(line);
  if (current?.state !== "waiting" || current.id !== id) return;

  const minutes = (n: number) => Date.now() + n * 60_000;
  if (result.ok) {
    // The model may only rearrange what the user wrote. An expression with a number of its
    // own — a price, a rate, a "fact" — is thrown away here, before it can be shown.
    const honest = usesOnlyNumbersFrom(line, result.expression, settings.value.engine);
    entries.set(
      line,
      honest
        ? { state: "read", expression: result.expression, note: result.note, scope: scope.key }
        : { state: "none", scope: scope.key },
    );
  } else {
    switch (result.reason) {
      case "cancelled":
        entries.delete(line);
        break;
      case "cannot_translate":
      case "refused":
        entries.set(line, { state: "none", scope: scope.key });
        break;
      case "no_key":
        entries.delete(line);
        hasKey.value = false;
        break;
      case "no_local_ai":
        entries.delete(line);
        localReady.value = false;
        break;
      case "bad_key":
        entries.set(line, { state: "later", until: minutes(10), scope: scope.key });
        if (!warnedAboutKey) {
          warnedAboutKey = true;
          showToast(
            "AI assist: the API key was not accepted. Check it in Settings.",
            undefined,
            6000,
          );
        }
        break;
      case "rate_limited":
        entries.set(line, {
          state: "later",
          until: Date.now() + (result.retryIn ?? 30) * 1000,
          scope: scope.key,
        });
        break;
      default:
        entries.set(line, { state: "later", until: minutes(1), scope: scope.key });
    }
  }
  assistMarks.value++;
  assistTick.value++;
  // Room for the next line in the queue.
  clearTimeout(timer);
  timer = setTimeout(flush, 0);
}

/** A new key was saved, or the feature was switched on: failures are worth another try. */
export function resetAssist() {
  warnedAboutKey = false;
  for (const [text, entry] of entries) if (entry.state === "later") entries.delete(text);
  assistTick.value++;
}

/** For the self-test: what is known about each line. */
export function assistReport() {
  return [...entries].map(([line, entry]) => ({ line, ...entry }));
}
