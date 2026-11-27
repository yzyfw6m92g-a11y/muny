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
} from "@numy/engine";

/** Dispatched when something outside the text changed: settings, prices, the clock. */
export const environmentChanged = StateEffect.define<null>();

export interface SheetHost {
  env(): EvalEnv;
  /** A result was clicked. */
  onCopy(result: LineResult, el: HTMLElement): void;
  onHover(result: LineResult | null, el: HTMLElement | null): void;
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

// ── highlighting ───────────────────────────────────────────────────────────────────────────

const marks = new Map<HighlightClass, Decoration>();
const markFor = (cls: HighlightClass) => {
  let deco = marks.get(cls);
  if (!deco) marks.set(cls, (deco = Decoration.mark({ class: `tok-${cls}` })));
  return deco;
};
const headerLine = Decoration.line({ class: "cm-header-line" });

function buildDecorations(view: EditorView, sheet: SheetResult): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const results = sheet.lines;
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = view.state.doc.lineAt(pos);
      const spans = results[line.number - 1]?.spans ?? [];
      if (spans.length === 1 && spans[0].cls === "header")
        builder.add(line.from, line.from, headerLine);
      for (const span of [...spans].sort((a, b) => a.from - b.from)) {
        const start = line.from + span.from;
        const end = Math.min(line.from + span.to, line.to);
        if (end > start) builder.add(start, end, markFor(span.cls));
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
        this.decorations = buildDecorations(view, resultsOf(view.state));
      }
      update(update: ViewUpdate) {
        if (
          update.docChanged ||
          update.viewportChanged ||
          resultsOf(update.startState) !== resultsOf(update.state)
        ) {
          this.decorations = buildDecorations(update.view, resultsOf(update.state));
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
