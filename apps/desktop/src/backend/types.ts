import type { QuoteState } from "@muny/engine";

/** A sheet on disk: a plain UTF-8 text file in the sheets folder. */
export interface DocMeta {
  /** File name without extension; also the title shown in the sidebar. */
  name: string;
  /** Last modified, epoch ms. */
  modified: number;
  pinned: boolean;
}

export interface SearchHit {
  name: string;
  /** Zero-based line number. */
  line: number;
  text: string;
}

export interface QuoteBatch {
  quotes: Record<string, QuoteState>;
  /** True when the network could not be reached and everything is from the on-disk cache. */
  offline: boolean;
}

/** Which sources the shell may use for shares and indices. */
export interface QuoteOptions {
  stockProvider: string;
  /** The user has opted in to Yahoo Finance's unofficial public endpoint. */
  allowUnofficial: boolean;
}

export interface TranslateRequest {
  /** Chosen by the caller, so that the request can be cancelled when the line is edited. */
  id: number;
  line: string;
  /** Names (never values) of variables and functions in scope. */
  variables: string[];
  functions: string[];
  model: string;
  /** Where the translating happens. */
  provider: "builtin" | "server" | "anthropic";
  /** For `server`: its OpenAI-compatible base address. */
  endpoint?: string;
  /** Ask again even if an answer is saved (used when measuring latency). */
  fresh?: boolean;
}

/** The built-in AI: a model and the engine that runs it, downloaded once. */
export interface LocalAiStatus {
  /** This system has a build of the engine. */
  supported: boolean;
  /** Downloaded and checked. */
  ready: boolean;
  downloading: { done: number; total: number } | null;
  /** Bytes still to download. */
  remaining: number;
  running: boolean;
  error: string | null;
  /** The model's name, for display. */
  model: string;
}

export type TranslateResult =
  | {
      ok: true;
      expression: string;
      note: string;
      /** Round trip in milliseconds; zero when the answer was already saved. */
      ms: number;
      cached?: boolean;
    }
  | {
      ok: false;
      reason:
        | "cannot_translate"
        | "no_key"
        | "no_local_ai"
        | "no_server"
        | "bad_key"
        | "refused"
        | "timeout"
        | "rate_limited"
        | "cancelled"
        | "error";
      message?: string;
      /** Seconds until it is worth asking again. */
      retryIn?: number;
    };

export interface UpdateInfo {
  version: string;
  notes: string;
}

export interface SaveFilter {
  name: string;
  extensions: string[];
}

export type AppEvent =
  | { type: "menu"; id: string }
  | { type: "window-focus"; focused: boolean }
  | { type: "maximized"; maximized: boolean }
  | { type: "docs-changed" }
  | { type: "settings-changed" }
  | { type: "update-ready"; version: string }
  | { type: "quick-shown" };

/**
 * Everything the UI asks of the outside world. The desktop shell implements it in Rust; a
 * browser implementation with in-memory data backs development and the visual tests.
 */
export interface Backend {
  readonly kind: "tauri" | "mock";

  // settings (an opaque JSON blob owned by the UI)
  loadSettings(): Promise<unknown>;
  saveSettings(settings: unknown): Promise<void>;

  // sheets
  docsFolder(): Promise<string>;
  chooseDocsFolder(): Promise<string | null>;
  listDocs(): Promise<DocMeta[]>;
  readDoc(name: string): Promise<string>;
  writeDoc(name: string, text: string): Promise<void>;
  renameDoc(from: string, to: string): Promise<void>;
  deleteDoc(name: string): Promise<void>;
  setPinned(name: string, pinned: boolean): Promise<void>;
  searchDocs(query: string): Promise<SearchHit[]>;
  revealDocsFolder(): Promise<void>;

  // live prices
  fetchQuotes(keys: string[], force: boolean, options: QuoteOptions): Promise<QuoteBatch>;
  cachedQuotes(): Promise<Record<string, QuoteState>>;

  // secrets live in the OS keychain; the UI can only ask whether one exists
  hasSecret(name: string): Promise<boolean>;
  setSecret(name: string, value: string | null): Promise<void>;

  // LLM assist
  translate(request: TranslateRequest): Promise<TranslateResult>;
  /** Stop waiting for a translation whose line has changed. */
  cancelTranslate(id: number): void;
  /** The built-in AI's state; downloading runs in the background. */
  localAiStatus(): Promise<LocalAiStatus>;
  localAiDownload(): Promise<void>;
  localAiCancel(): Promise<void>;
  localAiRemove(): Promise<void>;
  /** Called with download progress, and with null when the built-in AI's state changes. */
  onLocalAi(listener: (progress: { done: number; total: number } | null) => void): () => void;
  /** The models a local server such as LM Studio or Ollama offers. */
  serverModels(url: string): Promise<string[]>;

  // system
  copyText(text: string): Promise<void>;
  saveFile(
    suggestedName: string,
    data: Uint8Array | string,
    filters: SaveFilter[],
  ): Promise<boolean>;
  openExternal(url: string): Promise<void>;
  setQuickEntryHotkey(combo: string | null): Promise<boolean>;
  setLaunchAtLogin(enabled: boolean): Promise<void>;
  checkForUpdate(): Promise<UpdateInfo | null>;
  installUpdate(): Promise<void>;
  restart(): Promise<void>;

  // windows
  minimize(): void;
  toggleMaximize(): void;
  closeWindow(): void;
  hideQuickEntry(): void;
  showMainWindow(): void;
  /** Tell the shell the UI has painted, so the window can be shown without a flash. */
  ready(): void;

  on(listener: (event: AppEvent) => void): () => void;
}
