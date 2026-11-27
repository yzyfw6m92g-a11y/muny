import { backend } from "./backend";
import { editor, environment } from "./editor/Editor";
import {
  EXPORT_FORMATS,
  exportRows,
  lineWithResult,
  toCsv,
  toMarkdown,
  toText,
  type ExportFormat,
} from "./lib/export";
import { createDoc, currentDoc, flushSaves, textOf } from "./state/docs";
import { priceStatus, refreshQuotes } from "./state/prices";
import { settings, update } from "./state/settings";
import { panel, settingsTab, showToast } from "./state/ui";

// Everything a menu item, a button or a shortcut can do, in one place.

export const actions = {
  newSheet: () => void createDoc().then(() => editor.focus()),
  toggleSidebar: () => update({ sidebarOpen: !settings.value.sidebarOpen }),
  toggleKeypad: () => update({ keypadOpen: !settings.value.keypadOpen }),
  openSettings: (tab = "general") => {
    settingsTab.value = tab;
    panel.value = "settings";
  },
  openShortcuts: () => (panel.value = panel.value === "shortcuts" ? null : "shortcuts"),
  openAbout: () => (panel.value = "about"),
  closePanel: () => {
    panel.value = null;
    editor.focus();
  },

  async refreshPrices() {
    await refreshQuotes(true);
    showToast(priceStatus.value.offline ? "Offline — showing saved prices" : "Prices refreshed");
  },

  copyResult: () => editor.copyCurrentResult(),

  async copyLineWithResult() {
    const view = editor.view();
    const results = editor.results();
    if (!view || !results) return;
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    const r = results.lines[line.number - 1];
    const text = lineWithResult(line.text, r?.kind === "value" ? (r.text ?? "") : "");
    if (!text) return;
    await backend.copyText(text);
    showToast("Copied line with result");
  },

  async copySheet() {
    const name = currentDoc.value;
    if (!name) return;
    await backend.copyText(toText(exportRows(editor.text(), environment())));
    showToast("Copied sheet with results");
  },

  async exportSheet(format: ExportFormat, name = currentDoc.value) {
    if (!name) return;
    await flushSaves();
    const text =
      name === currentDoc.value ? editor.text() : textOf(name) || (await backend.readDoc(name));
    const rows = exportRows(text, environment());
    const spec = EXPORT_FORMATS.find((f) => f.id === format)!;
    let data: string | Uint8Array;
    if (format === "txt") data = toText(rows);
    else if (format === "md") data = toMarkdown(name, rows);
    else if (format === "csv") data = toCsv(rows);
    else data = await (await import("./lib/pdf")).toPdf(name, rows);
    const saved = await backend.saveFile(`${name}.${spec.extension}`, data, [
      { name: spec.label, extensions: [spec.extension] },
    ]);
    if (saved) showToast(`Exported as ${spec.label}`);
  },

  zoom(delta: number) {
    update({
      fontSize: delta === 0 ? 15 : Math.min(24, Math.max(12, settings.value.fontSize + delta)),
    });
  },
};
