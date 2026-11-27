import {
  RangeSetBuilder,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  gutter,
  GutterMarker,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import {
  Sheet,
  totalOf,
  type EvalEnv,
  type HighlightClass,
  type LineResult,
  type SheetResult,
  type Value,
} from "@muny/engine";

/** Dispatched when something outside the text changed: settings, prices, the clock. */
export const environmentChanged = StateEffect.define<null>();
/** Dispatched when only what is drawn beside the text changed (a translation is on its way). */
export const marksChanged = StateEffect.define<null>();

export interface SheetHost {
  env(): EvalEnv;
  /** A result was clicked. */
  onCopy(result: LineResult, el: HTMLElement): void;
  onHover(result: LineResult | null, el: HTMLElement | null): void;
  /** LLM assist: whether a translation of this line is on its way, and the note on one that came. */
  assist(line: string): { waiting: boolean; note?: string };
  /** The "read as" text beside a line was clicked: put the expression in the line's place. */
  onAccept(lineNumber: number, expression: string): void;
  onHint(text: string | null, el: HTMLElement | null): void;
}

const docLines = (state: EditorState): string[] => {
  const out: string[] = [];
  for (const line of state.doc.iterLines()) out.push(line);
  return out;
};

// ── result column ──────────────────────────────────────────────────────────────────────────

class ResultMarker extends GutterMarker {
  constructor(
    readonly result: LineResult,
    readonly host: SheetHost,
  ) {
    super();
  }

  override eq(other: ResultMarker): boolean {
    const a = this.result;
    const b = other.result;
    return (
      a.kind === b.kind &&
      a.text === b.text &&
      a.full === b.full &&
      a.message === b.message &&
      a.note === b.note &&
      a.stale === b.stale &&
      a.approx === b.approx &&
      (a.live?.length ?? 0) === (b.live?.length ?? 0) &&
      (a.live ?? []).every((ref, i) => ref.quote.ts === b.live![i].quote.ts)
    );
  }

  override toDOM(): HTMLElement {
    const r = this.result;
    const el = document.createElement("div");
    el.className = `res res-${r.kind}`;
    if (r.kind === "value") {
      if (r.live) {
        el.classList.add(r.stale ? "res-stale" : "res-live");
        const dot = document.createElement("span");
        dot.className = "res-dot";
        dot.setAttribute("aria-hidden", "true");
        el.append(dot);
      }
      const text = document.createElement("span");
      text.className = "res-text";
      text.textContent = r.text ?? "";
      el.append(text);
      el.setAttribute("role", "button");
      el.setAttribute("aria-label", `${r.text}${r.stale ? ", out of date" : ""}. Click to copy.`);
      el.addEventListener("mousedown", (e) => e.preventDefault());
      el.addEventListener("click", () => this.host.onCopy(r, el));
    } else if (r.kind === "error") {
      const mark = document.createElement("span");
      mark.className = "res-mark";
      el.append(mark);
      el.setAttribute("aria-label", `Can't calculate: ${r.message}`);
    } else if (r.kind === "pending") {
      el.textContent = "…";
      el.setAttribute("aria-label", "Waiting for live prices");
    } else if (r.note) {
      el.classList.add("res-note");
      el.textContent = "⋯";
      el.setAttribute("aria-label", r.note);
    }
    el.addEventListener("mouseenter", () => this.host.onHover(r, el));
    el.addEventListener("mouseleave", () => this.host.onHover(null, null));
    return el;
  }
}

// ── how a line was read ────────────────────────────────────────────────────────────────────

/**
 * Shown after a line that an AI model translated: the expression it was read as, which is
 * what the result beside it was calculated from. Clicking it (or Tab) replaces the line.
 */
class ReadingWidget extends WidgetType {
  constructor(
    readonly line: number,
    /** `null` while the translation is still on its way. */
    readonly expression: string | null,
    readonly note: string,
    readonly active: boolean,
    readonly host: SheetHost,
  ) {
    super();
  }

  override eq(other: ReadingWidget): boolean {
    return (
      other.line === this.line &&
      other.expression === this.expression &&
      other.note === this.note &&
      other.active === this.active
    );
  }

  override toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = "ghost";
    el.dataset.ghostLine = String(this.line);
    const badge = document.createElement("span");
    badge.className = "ghost-ai";
    badge.textContent = "AI";
    el.append(badge);
    if (this.expression === null) {
      el.classList.add("ghost-wait");
      el.append("reading…");
      el.setAttribute("aria-label", "An AI model is reading this line");
      return el;
    }
    const expression = this.expression;
    const code = document.createElement("b");
    code.textContent = expression;
    el.append("read as: ", code);
    if (this.active) {
      const key = document.createElement("kbd");
      key.textContent = "Tab";
      el.append(key);
    }
    el.setAttribute("role", "button");
    el.setAttribute(
      "aria-label",
      `Read by AI as ${expression}. Press Tab on this line to replace it with that.`,
    );
    el.addEventListener("mousedown", (e) => e.preventDefault());
    el.addEventListener("click", () => this.host.onAccept(this.line, expression));
    const hint =
      (this.note ? `${this.note[0].toUpperCase()}${this.note.slice(1)}. ` : "") +
      "An AI model read the line; the app did the arithmetic. Click to replace the line.";
    el.addEventListener("mouseenter", () => this.host.onHint(hint, el));
    el.addEventListener("mouseleave", () => this.host.onHint(null, null));
    return el;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

// ── highlighting ───────────────────────────────────────────────────────────────────────────

const marks = new Map<HighlightClass, Decoration>();
const markFor = (cls: HighlightClass) => {
  let deco = marks.get(cls);
  if (!deco) marks.set(cls, (deco = Decoration.mark({ class: `tok-${cls}` })));
  return deco;
};
const headerLine = Decoration.line({ class: "cm-header-line" });

function buildDecorations(view: EditorView, sheet: SheetResult, host: SheetHost): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const results = sheet.lines;
  const cursor = view.state.doc.lineAt(view.state.selection.main.head).number;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = view.state.doc.lineAt(pos);
      const result = results[line.number - 1];
      const spans = result?.spans ?? [];
      if (spans.length === 1 && spans[0].cls === "header")
        builder.add(line.from, line.from, headerLine);
      for (const span of [...spans].sort((a, b) => a.from - b.from)) {
        const start = line.from + span.from;
        const end = Math.min(line.from + span.to, line.to);
        if (end > start) builder.add(start, end, markFor(span.cls));
      }
      if (result?.language || result?.reading !== undefined) {
        const { waiting, note } = host.assist(line.text);
        const reading = result.reading ?? (waiting ? null : undefined);
        if (reading !== undefined) {
          const active = line.number === cursor;
          const widget = new ReadingWidget(line.number, reading, note ?? "", active, host);
          builder.add(line.to, line.to, Decoration.widget({ widget, side: 1 }));
        }
      }
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

// ── the extension ──────────────────────────────────────────────────────────────────────────

/** The engine cache for one document plus its latest results. */
interface SheetData {
  sheet: Sheet;
  result: SheetResult;
}

export interface SheetExtension {
  extension: Extension;
  /** The latest results for an editor state. */
  results(state: EditorState): SheetResult;
}

/**
 * Evaluates the document on every change and shows the results beside it. Each document keeps
 * its own engine cache (inside the state field), so an edit recomputes only the lines it affects.
 */
export function sheetExtension(host: SheetHost): SheetExtension {
  const data = StateField.define<SheetData>({
    create: (state) => {
      const sheet = new Sheet();
      return { sheet, result: sheet.evaluateLines(docLines(state), host.env()) };
    },
    update: (value, tr) =>
      tr.docChanged || tr.effects.some((e) => e.is(environmentChanged))
        ? { sheet: value.sheet, result: value.sheet.evaluateLines(docLines(tr.state), host.env()) }
        : value,
  });
  const resultsOf = (state: EditorState) => state.field(data).result;

  const column = gutter({
    class: "cm-results",
    side: "after",
    lineMarker(view, line) {
      const n = view.state.doc.lineAt(line.from).number - 1;
      const r = resultsOf(view.state).lines[n];
      return r && (r.kind !== "empty" || r.note) ? new ResultMarker(r, host) : null;
    },
    lineMarkerChange: (update) => resultsOf(update.startState) !== resultsOf(update.state),
  });

  const highlighter = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildDecorations(view, resultsOf(view.state), host);
      }
      update(update: ViewUpdate) {
        const line = (state: EditorState) => state.doc.lineAt(state.selection.main.head).number;
        if (
          update.docChanged ||
          update.viewportChanged ||
          resultsOf(update.startState) !== resultsOf(update.state) ||
          line(update.startState) !== line(update.state) ||
          update.transactions.some((tr) => tr.effects.some((e) => e.is(marksChanged)))
        ) {
          this.decorations = buildDecorations(update.view, resultsOf(update.state), host);
        }
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );

  return { extension: [data, column, highlighter], results: resultsOf };
}

// ── totals for the footer ──────────────────────────────────────────────────────────────────

export interface Total {
  label: string;
  text: string;
  full: string;
  count: number;
}

/**
 * The total to show in the footer: of the selected lines when several are selected, otherwise
 * of the block (back to the last blank line or header, and on to the next) around the cursor.
 */
export function footerTotalOf(
  state: EditorState,
  results: SheetResult,
  env: EvalEnv,
): Total | null {
  const lines = results.lines;
  const sel = state.selection.main;
  const first = state.doc.lineAt(sel.from).number - 1;
  const last = state.doc.lineAt(sel.to).number - 1;
  let from = first;
  let to = last;
  let label = "Selection";
  if (first === last) {
    label = "Block";
    if (lines[first]?.boundary) return null;
    while (from > 0 && !lines[from - 1]?.boundary) from--;
    while (to < lines.length - 1 && !lines[to + 1]?.boundary) to++;
  }
  const values: Value[] = [];
  for (let i = from; i <= to; i++) {
    const r = lines[i];
    if (r?.kind === "value" && r.value && !r.derived && r.value.kind !== "date")
      values.push(r.value);
  }
  if (values.length < 2) return null;
  const total = totalOf(values, env);
  if (!total?.text) return null;
  return { label, text: total.text, full: total.full ?? total.text, count: values.length };
}
