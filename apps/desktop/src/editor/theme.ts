import { EditorView } from "@codemirror/view";

/**
 * Structural editor styles. Everything visual refers to the design tokens, so one theme serves
 * both the light and the dark palette.
 */
export const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "transparent",
    color: "var(--text)",
    containerType: "inline-size",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    fontSize: "var(--sheet-size)",
    lineHeight: "var(--sheet-line)",
    fontVariantNumeric: "tabular-nums",
    overflowX: "hidden",
    // The scrollbar's space is always reserved, so text never shifts when a sheet grows past
    // the window. Both declarations are needed: WebKit ignores the gutter for styled
    // scrollbars, and Chromium gives a hidden scrollbar no width.
    overflowY: "scroll",
    scrollbarGutter: "stable",
  },
  ".cm-content": {
    padding: "var(--s5) 0 40vh var(--sheet-gutter)",
    caretColor: "var(--accent)",
  },
  ".cm-line": { padding: "0 var(--s4) 0 0" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
    {
      backgroundColor: "var(--selection)",
    },
  ".cm-placeholder": { color: "var(--text-3)", fontStyle: "normal" },

  // The result column is a gutter placed after the content.
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "var(--accent)",
    border: "none",
    marginRight: "var(--sheet-gutter)",
  },
  ".cm-results": { width: "var(--result-col)" },
  ".cm-results .cm-gutterElement": {
    display: "flex",
    justifyContent: "flex-end",
    alignItems: "flex-start",
    padding: "0",
  },

  // Autocomplete popup.
  ".cm-tooltip": {
    backgroundColor: "var(--bg-raised)",
    color: "var(--text)",
    border: "none",
    borderRadius: "var(--r3)",
    boxShadow: "var(--shadow)",
    overflow: "hidden",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    fontFamily: "var(--font-ui)",
    fontSize: "var(--text-md)",
    maxHeight: "232px",
    minWidth: "240px",
    maxWidth: "420px",
    padding: "var(--s1)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    alignItems: "baseline",
    gap: "var(--s4)",
    padding: "5px var(--s2)",
    borderRadius: "var(--r2)",
    lineHeight: "1.4",
  },
  ".cm-tooltip-autocomplete ul li[aria-selected]": {
    backgroundColor: "var(--accent-soft)",
    color: "var(--text)",
  },
  ".cm-completionLabel": { fontFamily: "var(--font-mono)", fontSize: "var(--text-md)" },
  ".cm-completionMatchedText": { textDecoration: "none", color: "var(--accent)" },
  ".cm-completionDetail": {
    marginLeft: "auto",
    fontStyle: "normal",
    color: "var(--text-3)",
    fontSize: "var(--text-sm)",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});
