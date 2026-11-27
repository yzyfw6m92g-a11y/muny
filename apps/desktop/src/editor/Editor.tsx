import {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  completionStatus,
  moveCompletionSelection,
  selectedCompletion,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { EditorState, type Extension } from "@codemirror/state";
import { drawSelection, EditorView, keymap, placeholder, type ViewUpdate } from "@codemirror/view";
import { effect, signal, untracked } from "@preact/signals";
import type { EvalEnv, LineResult, SheetResult } from "@muny/engine";
import { h } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { backend } from "../backend";
import { ResultTip } from "../components/ResultTip";
import {
  assistMarks,
  assistNote,
  assistTick,
  considerSheet,
  hasKey,
  noteEdit as noteTyping,
  readingOf,
} from "../state/assist";
import { currentDoc, noteEdit, reloadTick, textOf } from "../state/docs";
import { priceBook, pricesTick, requestQuotes, watchQuotes } from "../state/prices";
import { settings } from "../state/settings";
import { isKnownTicker, tickersEpoch } from "../state/tickers";
import {
  announcement,
  footerTotal,
  hideTooltip,
  liveCount,
  needsSource,
  showToast,
  showTooltip,
} from "../state/ui";
import { completionSource } from "./complete";
import {
  environmentChanged,
  footerTotalOf,
  marksChanged,
  sheetExtension,
  type SheetHost,
} from "./sheet";
import { editorTheme } from "./theme";

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** Bumped once a minute so that lines using `now` stay current. */
const clockTick = signal(0);

export function environment(): EvalEnv {
  return {
    settings: settings.value.engine,
    now: Date.now(),
    timeZone: localZone,
    prices: priceBook,
    isKnownTicker,
    // Either a longer ticker list or a new AI reading means every line is worth another look.
    epoch: tickersEpoch.value * 1_000_000 + assistTick.value,
    translate: readingOf,
  };
}

let view: EditorView | undefined;
let openName: string | null = null;
/** The latest results; autocomplete reads its (lazily built) symbol list. */
let latest: SheetResult | undefined;
const states = new Map<string, EditorState>();
let announceTimer: ReturnType<typeof setTimeout> | undefined;

/** Hooks other features attach to: each is called with the latest results after every change. */
const resultListeners = new Set<(results: SheetResult, view: EditorView) => void>();
export function onResults(listener: (results: SheetResult, view: EditorView) => void) {
  resultListeners.add(listener);
  return () => resultListeners.delete(listener);
}

/** Extra editor extensions contributed by other features (the AI ghost text). */
const extraExtensions: Extension[] = [];
export function registerExtension(extension: Extension) {
  extraExtensions.push(extension);
}

async function copyResult(result: LineResult, el?: HTMLElement | null) {
  if (result.kind !== "value" || !result.text) return;
  await backend.copyText(result.text);
  showToast(`Copied ${result.text}`);
  announcement.value = `Copied ${result.text}`;
  if (el) {
    el.classList.remove("res-flash");
    void el.offsetWidth;
    el.classList.add("res-flash");
  }
}

const host: SheetHost = {
  env: environment,
  onCopy: (result, el) => void copyResult(result, el),
  onHover: (result, el) => {
    if (!result || !el) return hideTooltip();
    if (result.kind === "empty" && !result.note) return hideTooltip();
    showTooltip(el, h(ResultTip, { result }), "left");
  },
  assist: assistNote,
  onAccept: (line, expression) => editor.replaceLine(line, expression),
  onHint: (text, el) => (text && el ? showTooltip(el, text, "bottom") : hideTooltip()),
};

const sheet = sheetExtension(host);

function currentLineResult(state: EditorState): LineResult | undefined {
  const line = state.doc.lineAt(state.selection.main.head).number - 1;
  return sheet.results(state).lines[line];
}

function afterChange(state: EditorState, resultsChanged: boolean, selectionChanged: boolean) {
  const results = sheet.results(state);
  if (resultsChanged) {
    latest = results;
    if (results.needed.length) requestQuotes(results.needed);
    watchQuotes(results.liveKeys);
    liveCount.value = results.liveKeys.length;
    needsSource.value = results.lines.reduce((n, l) => n + (l.needsSource ? 1 : 0), 0);
    if (view) for (const listener of resultListeners) listener(results, view);
    // Lines the calculator could not read may be worth asking an AI model about.
    const lines: string[] = [];
    for (const line of state.doc.iterLines()) lines.push(line);
    considerSheet(results, lines, state.doc.lineAt(state.selection.main.head).number - 1);
  }
  if (resultsChanged || selectionChanged) {
    footerTotal.value = footerTotalOf(state, results, environment());
    // Screen readers hear the result of the line the cursor is on, once typing pauses.
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      const r = currentLineResult(state);
      announcement.value =
        r?.kind === "value"
          ? `Result: ${r.text}`
          : r?.kind === "error"
            ? `Can't calculate: ${r.message}`
            : "";
    }, 700);
  }
}

function onUpdate(update: ViewUpdate) {
  if (update.docChanged && openName) noteEdit(openName, update.state.doc.toString());
  if (update.docChanged) noteTyping();
  const changed = sheet.results(update.startState) !== sheet.results(update.state);
  if (changed || update.selectionSet) afterChange(update.state, changed, update.selectionSet);
}

function buildExtensions(): Extension[] {
  return [
    history(),
    drawSelection(),
    EditorView.lineWrapping,
    EditorState.tabSize.of(2),
    placeholder("Type a calculation — try  20% of 150"),
    sheet.extension,
    ...extraExtensions,
    autocompletion({
      override: [completionSource(() => latest?.symbols ?? [])],
      defaultKeymap: false,
      icons: false,
      selectOnOpen: false,
      maxRenderedOptions: 30,
      tooltipClass: () => "cm-muny-complete",
    }),
    keymap.of([
      // Tab takes the highlighted suggestion, or the first one. Enter always makes a new line
      // unless a suggestion was picked with the arrow keys.
      {
        key: "Tab",
        run: (v) => {
          const suggesting = completionStatus(v.state) === "active";
          // A suggestion picked with the arrow keys comes first.
          if (suggesting && selectedCompletion(v.state)) return acceptCompletion(v);
          // On a line an AI model has read, Tab takes its reading.
          const line = v.state.doc.lineAt(v.state.selection.main.head);
          const reading = sheet.results(v.state).lines[line.number - 1]?.reading;
          if (reading !== undefined) {
            closeCompletion(v);
            editor.replaceLine(line.number, reading);
            return true;
          }
          if (!suggesting) return false;
          moveCompletionSelection(true)(v);
          return acceptCompletion(v);
        },
      },
      { key: "Enter", run: (v) => selectedCompletion(v.state) !== null && acceptCompletion(v) },
      { key: "ArrowDown", run: moveCompletionSelection(true) },
      { key: "ArrowUp", run: moveCompletionSelection(false) },
      { key: "Escape", run: closeCompletion },
      {
        key: "Mod-Shift-c",
        run: (v) => {
          const r = currentLineResult(v.state);
          if (r) void copyResult(r);
          return true;
        },
      },
      ...historyKeymap,
      ...defaultKeymap,
    ]),
    EditorView.updateListener.of(onUpdate),
    EditorView.contentAttributes.of({
      "aria-label": "Sheet. Each line is a calculation; results are announced as you move.",
      spellcheck: "false",
      autocorrect: "off",
      autocapitalize: "off",
    }),
    editorTheme,
  ];
}

let extensions: Extension[] | undefined;

function showDoc(name: string | null) {
  if (!view) return;
  extensions ??= buildExtensions();
  if (openName && openName !== name) states.set(openName, view.state);
  openName = name;
  const text = name ? textOf(name) : "";
  let state = name ? states.get(name) : undefined;
  if (!state || state.doc.toString() !== text)
    state = EditorState.create({ doc: text, extensions });
  view.setState(state);
  // A cached state was evaluated with an older clock and older prices.
  view.dispatch({ effects: environmentChanged.of(null) });
  afterChange(view.state, true, true);
}

/** What the rest of the app can do to the editor. */
export const editor = {
  focus: () => view?.focus(),
  hasFocus: () => view?.hasFocus ?? false,
  text: () => view?.state.doc.toString() ?? "",
  results: (): SheetResult | undefined => (view ? sheet.results(view.state) : undefined),
  view: () => view,

  /** Type text at the cursor (keypad keys). `back` moves the cursor left afterwards. */
  insert(text: string, back = 0) {
    if (!view) return;
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length - back },
      userEvent: "input.type",
      scrollIntoView: true,
    });
    view.focus();
  },
  /**
   * If the character after the cursor is `ch`, step over it instead of typing another. Lets the
   * keypad's `)` close the bracket that `sin(` or `√` opened.
   */
  typeOver(ch: string): boolean {
    if (!view) return false;
    const { from, to } = view.state.selection.main;
    if (from !== to || view.state.sliceDoc(from, from + ch.length) !== ch) return false;
    view.dispatch({ selection: { anchor: from + ch.length }, scrollIntoView: true });
    view.focus();
    return true;
  },
  /** Start a new line below the current one, wherever in the line the cursor is. */
  newLine() {
    if (!view) return;
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    view.dispatch({
      changes: { from: line.to, insert: "\n" },
      selection: { anchor: line.to + 1 },
      userEvent: "input",
      scrollIntoView: true,
    });
    view.focus();
  },
  backspace() {
    if (!view) return;
    const { from, to } = view.state.selection.main;
    if (from === to && from === 0) return;
    view.dispatch({
      changes: { from: from === to ? from - 1 : from, to },
      userEvent: "delete.backward",
    });
    view.focus();
  },
  clearLine() {
    if (!view) return;
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    view.dispatch({ changes: { from: line.from, to: line.to }, selection: { anchor: line.from } });
    view.focus();
  },
  /** Replace one line (accepting an AI translation). */
  replaceLine(lineNumber: number, text: string) {
    if (!view || lineNumber < 1 || lineNumber > view.state.doc.lines) return;
    const line = view.state.doc.line(lineNumber);
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: text },
      selection: { anchor: line.from + text.length },
      userEvent: "input.complete",
    });
  },
  goToLine(lineNumber: number) {
    if (!view) return;
    const line = view.state.doc.line(Math.min(Math.max(lineNumber, 1), view.state.doc.lines));
    view.dispatch({ selection: { anchor: line.from, head: line.to }, scrollIntoView: true });
    view.focus();
  },
  copyCurrentResult() {
    if (!view) return;
    const r = currentLineResult(view.state);
    if (r) void copyResult(r);
  },
  /** Re-evaluate with the current settings, prices and clock. */
  refresh() {
    view?.dispatch({ effects: environmentChanged.of(null) });
  },
};

export function Editor() {
  const parent = useRef<HTMLDivElement>(null);

  useEffect(() => {
    view = new EditorView({ parent: parent.current!, state: EditorState.create({ doc: "" }) });
    const stops = [
      effect(() => {
        void reloadTick.value;
        const name = currentDoc.value;
        // Evaluating reads settings and prices; those must not make this effect run again, or
        // changing a setting would swap in a fresh editor state and lose the cursor and undo.
        untracked(() => showDoc(name));
      }),
      effect(() => {
        void settings.value.engine;
        void settings.value.llmEnabled;
        void hasKey.value;
        void assistTick.value;
        void pricesTick.value;
        void clockTick.value;
        void tickersEpoch.value;
        editor.refresh();
      }),
      effect(() => {
        void assistMarks.value;
        if (!view) return;
        view.dispatch({ effects: marksChanged.of(null) });
        // Something is about to be shown beside a line: move the list of suggestions out of
        // its way, unless one has been picked.
        if (completionStatus(view.state) === "active" && !selectedCompletion(view.state))
          closeCompletion(view);
      }),
    ];
    // Tick at the top of each minute.
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      clockTick.value++;
      timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    view.focus();
    return () => {
      stops.forEach((stop) => stop());
      clearTimeout(timer);
      view?.destroy();
      view = undefined;
      openName = null;
    };
  }, []);

  return <div class="editor" ref={parent} />;
}
