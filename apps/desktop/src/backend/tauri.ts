import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { QuoteState } from "@muny/engine";
import type {
  AppEvent,
  Backend,
  DocMeta,
  LocalAiStatus,
  QuoteBatch,
  SaveFilter,
  SearchHit,
  TranslateRequest,
  TranslateResult,
  UpdateInfo,
} from "./types";

/** The real backend: every call is a command implemented in `src-tauri`. */
export function createTauriBackend(): Backend {
  const win = getCurrentWindow();
  const listeners = new Set<(event: AppEvent) => void>();
  const emit = (event: AppEvent) => listeners.forEach((l) => l(event));

  void listen<AppEvent>("app-event", (e) => emit(e.payload));
  void win.onFocusChanged(({ payload }) => emit({ type: "window-focus", focused: payload }));
  void win.onResized(async () => emit({ type: "maximized", maximized: await win.isMaximized() }));

  return {
    kind: "tauri",
    loadSettings: () => invoke("settings_load"),
    saveSettings: (settings) => invoke("settings_save", { settings }),

    docsFolder: () => invoke<string>("docs_folder"),
    chooseDocsFolder: () => invoke<string | null>("docs_choose_folder"),
    listDocs: () => invoke<DocMeta[]>("docs_list"),
    readDoc: (name) => invoke<string>("docs_read", { name }),
    writeDoc: (name, text) => invoke("docs_write", { name, text }),
    renameDoc: (from, to) => invoke("docs_rename", { from, to }),
    deleteDoc: (name) => invoke("docs_delete", { name }),
    setPinned: (name, pinned) => invoke("docs_set_pinned", { name, pinned }),
    searchDocs: (query) => invoke<SearchHit[]>("docs_search", { query }),
    revealDocsFolder: () => invoke("docs_reveal"),

    fetchQuotes: (keys, force, options) =>
      invoke<QuoteBatch>("quotes_fetch", { keys, force, options }),
    cachedQuotes: () => invoke<Record<string, QuoteState>>("quotes_cached"),

    hasSecret: (name) => invoke<boolean>("secret_exists", { name }),
    setSecret: (name, value) => invoke("secret_set", { name, value }),

    translate: (request: TranslateRequest) => invoke<TranslateResult>("llm_translate", { request }),
    cancelTranslate: (id) => void invoke("llm_cancel", { id }),
    localAiStatus: () => invoke<LocalAiStatus>("local_ai_status"),
    localAiDownload: () => invoke("local_ai_download"),
    localAiCancel: () => invoke("local_ai_cancel"),
    localAiRemove: () => invoke("local_ai_remove"),
    onLocalAi: (listener) => {
      const stops = [
        listen<{ done: number; total: number }>("local-ai-progress", (e) => listener(e.payload)),
        listen("local-ai-changed", () => listener(null)),
      ];
      return () => stops.forEach((stop) => void stop.then((unlisten) => unlisten()));
    },
    serverModels: (url) => invoke<string[]>("llm_server_models", { url }),

    copyText: (text) => invoke("copy_text", { text }),
    saveFile: (suggestedName, data, filters: SaveFilter[]) =>
      invoke<boolean>("save_file", {
        suggestedName,
        filters,
        text: typeof data === "string" ? data : null,
        bytes: typeof data === "string" ? null : Array.from(data),
      }),
    openExternal: (url) => invoke("open_external", { url }),
    setQuickEntryHotkey: (combo) => invoke<boolean>("quick_set_hotkey", { combo }),
    setLaunchAtLogin: (enabled) => invoke("set_launch_at_login", { enabled }),
    checkForUpdate: () => invoke<UpdateInfo | null>("update_check"),
    installUpdate: () => invoke("update_install"),
    restart: () => invoke("restart_app"),

    minimize: () => void win.minimize(),
    toggleMaximize: () => void win.toggleMaximize(),
    closeWindow: () => void win.close(),
    hideQuickEntry: () => void invoke("quick_hide"),
    showMainWindow: () => void invoke("show_main"),
    ready: () => void invoke("window_ready"),

    on: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
