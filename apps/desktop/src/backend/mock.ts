import type { Quote, QuoteState } from "@muny/engine";
import { LISBON_NAME, LISBON_SHEET, WELCOME_NAME, welcomeSheet } from "../data/welcome";
import type {
  AppEvent,
  Backend,
  DocMeta,
  QuoteBatch,
  TranslateRequest,
  TranslateResult,
} from "./types";

/**
 * The backend used in a plain browser: development (`npm run dev:web`) and the visual tests.
 * Data is in memory and deterministic. URL parameters shape it:
 *   ?offline=1   price fetches fail, so cached values show as stale
 *   ?llm=1       pretend an API key is stored (canned translations)
 *   ?empty=1     start with no sheets
 */
const params = new URLSearchParams(location.search);

const quote = (price: number, extra: Partial<Quote> = {}): Quote => ({
  price,
  ts: Date.now() - 42_000,
  source: "Demo data",
  ...extra,
});

const QUOTES: Record<string, QuoteState> = {
  "FX:EUR": quote(1.0872, { source: "ECB via Frankfurter", market: "daily" }),
  "FX:GBP": quote(1.2714, { source: "ECB via Frankfurter", market: "daily" }),
  "FX:JPY": quote(0.006431, { source: "ECB via Frankfurter", market: "daily" }),
  "FX:CAD": quote(0.7135, { source: "ECB via Frankfurter", market: "daily" }),
  "FX:CHF": quote(1.1302, { source: "ECB via Frankfurter", market: "daily" }),
  "FX:INR": quote(0.01186, { source: "ECB via Frankfurter", market: "daily" }),
  "FX:AUD": quote(0.6502, { source: "ECB via Frankfurter", market: "daily" }),
  "CRYPTO:BTC": quote(97214.5, { source: "Coinbase", market: "24h" }),
  "CRYPTO:ETH": quote(3391.2, { source: "Coinbase", market: "24h" }),
  "STOCK:AAPL": quote(231.42, {
    currency: "USD",
    name: "Apple Inc.",
    market: "open",
    source: "Yahoo Finance",
  }),
  "STOCK:MSFT": quote(424.18, {
    currency: "USD",
    name: "Microsoft Corporation",
    market: "open",
    source: "Yahoo Finance",
  }),
  "STOCK:NVDA": quote(141.07, {
    currency: "USD",
    name: "NVIDIA Corporation",
    market: "open",
    source: "Yahoo Finance",
  }),
  "INDEX:SPX": quote(6012.38, { name: "S&P 500", market: "open", source: "Yahoo Finance" }),
  "INDEX:NDX": quote(21034.7, { name: "Nasdaq 100", market: "open", source: "Yahoo Finance" }),
  "INDEX:FTSE": quote(8312.5, { name: "FTSE 100", market: "closed", source: "Yahoo Finance" }),
};

const TRANSLATIONS: Record<string, { expression: string; note: string }> = {
  "how much are 12 shares of nvidia in pounds": {
    expression: "12 NVDA in GBP",
    note: "12 shares of NVIDIA, converted to pounds",
  },
  "tip 18% on $64.50 split 3 ways": {
    expression: "($64.50 + 18%) / 3",
    note: "bill plus 18% tip, divided by 3",
  },
  "monthly payment on 400k at 6.5% over 30 years": {
    expression: "pmt(400k, 6.5%, 30 years)",
    note: "monthly loan payment",
  },
  "40 hours at $28 per hour": {
    expression: "$28/hour * 40 hours",
    note: "hours times hourly rate",
  },
  "my salary plus a 5% raise": {
    expression: "salary + 5%",
    note: "salary plus five percent",
  },
  // A reply that brings in a number of its own: the app must throw it away.
  "what is 3 apples at the usual price": {
    expression: "3 * $0.79",
    note: "apples at 79 cents",
  },
};

export function createMockBackend(): Backend {
  const offline = params.get("offline") === "1";
  const hasKey = params.get("llm") === "1";
  const now = Date.now();
  const docs = new Map<string, { text: string; modified: number; pinned: boolean }>();
  if (params.get("empty") !== "1") {
    docs.set(WELCOME_NAME, { text: welcomeSheet(), modified: now - 60_000, pinned: true });
    docs.set(LISBON_NAME, { text: LISBON_SHEET, modified: now - 3_600_000, pinned: false });
    docs.set("Monthly budget", {
      text: "# Monthly budget\nRent: $1,450\nGroceries: $520\nTransport: $140\nFun: $200\nsum\n\nincome = $4,800\nincome - prev\nprev / income as %\n",
      modified: now - 86_400_000,
      pinned: false,
    });
    docs.set("Scratch", { text: "", modified: now - 3 * 86_400_000, pinned: false });
  }
  let settings: unknown = null;
  const secrets = new Set<string>(hasKey ? ["anthropic"] : []);
  // ?llm=1 also has the built-in AI downloaded, so the tests exercise the default path.
  let localReady = hasKey;
  const localListeners = new Set<(p: { done: number; total: number } | null) => void>();
  const listeners = new Set<(event: AppEvent) => void>();
  const emit = (event: AppEvent) => listeners.forEach((l) => l(event));
  const sorted = (): DocMeta[] =>
    [...docs.entries()].map(([name, d]) => ({ name, modified: d.modified, pinned: d.pinned }));

  return {
    kind: "mock",
    loadSettings: async () => settings,
    saveSettings: async (value) => {
      settings = value;
    },
    docsFolder: async () => "~/Muny",
    chooseDocsFolder: async () => null,
    listDocs: async () => sorted(),
    readDoc: async (name) => docs.get(name)?.text ?? "",
    writeDoc: async (name, text) => {
      const existing = docs.get(name);
      docs.set(name, { text, modified: Date.now(), pinned: existing?.pinned ?? false });
    },
    renameDoc: async (from, to) => {
      const doc = docs.get(from);
      if (!doc) return;
      if (docs.has(to)) throw new Error(`A sheet named “${to}” already exists`);
      docs.delete(from);
      docs.set(to, doc);
    },
    deleteDoc: async (name) => {
      docs.delete(name);
    },
    setPinned: async (name, pinned) => {
      const doc = docs.get(name);
      if (doc) doc.pinned = pinned;
    },
    searchDocs: async (query) => {
      const q = query.trim().toLowerCase();
      if (!q) return [];
      const hits = [];
      for (const [name, doc] of docs) {
        const lines = doc.text.split("\n");
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].toLowerCase().includes(q)) hits.push({ name, line: i, text: lines[i] });
        }
      }
      return hits.slice(0, 200);
    },
    revealDocsFolder: async () => {},

    fetchQuotes: async (keys, _force, options): Promise<QuoteBatch> => {
      // With the built-in feed switched off (and no key, which the stand-in never has) shares
      // have no source. ?stocks=down: the feed is on but not answering, so saved prices are
      // served, marked as out of date.
      const off = !options.allowUnofficial;
      const down = params.get("stocks") === "down";
      const quotes: Record<string, QuoteState> = {};
      for (const key of keys) {
        const hit = QUOTES[key];
        const market = key.startsWith("STOCK:") || key.startsWith("INDEX:");
        if (market && off) quotes[key] = { error: "no_source" };
        else if (market && down && hit && !("error" in hit)) {
          quotes[key] = { ...hit, stale: true, ts: now - 26 * 3_600_000 };
        } else if (hit && !("error" in hit)) {
          quotes[key] = offline ? { ...hit, stale: true, ts: now - 5 * 3_600_000 } : hit;
        } else quotes[key] = { error: offline ? "unavailable" : "not_found" };
      }
      return { quotes, offline };
    },
    cachedQuotes: async () => ({}),

    hasSecret: async (name) => secrets.has(name),
    setSecret: async (name, value) => {
      if (value) secrets.add(name);
      else secrets.delete(name);
    },

    translate: async (request: TranslateRequest): Promise<TranslateResult> => {
      // Tests read this to check what was asked — and that nothing was, when it should not be.
      const asked = ((window as unknown as { __asked?: TranslateRequest[] }).__asked ??= []);
      asked.push(request);
      if (request.provider === "builtin" && !localReady)
        return { ok: false, reason: "no_local_ai" };
      if (request.provider === "anthropic" && !secrets.has("anthropic"))
        return { ok: false, reason: "no_key" };
      if (request.provider === "server" && !request.endpoint)
        return { ok: false, reason: "no_server" };
      // ?llm=slow leaves requests hanging, to show the waiting state.
      if (params.get("llmDelay") === "forever") return new Promise(() => {});
      await new Promise((resolve) => setTimeout(resolve, 120));
      const hit = TRANSLATIONS[request.line.trim().toLowerCase()];
      return hit ? { ok: true, ...hit, ms: 480 } : { ok: false, reason: "cannot_translate" };
    },
    cancelTranslate: () => {},
    localAiStatus: async () => ({
      supported: true,
      ready: localReady,
      downloading: null,
      remaining: localReady ? 0 : 1_124_340_731,
      running: false,
      error: null,
      model: "Qwen3 1.7B",
    }),
    localAiDownload: async () => {
      const total = 1_124_340_731;
      for (let step = 1; step <= 4; step++) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        localListeners.forEach((l) => l({ done: (total * step) / 4, total }));
      }
      localReady = true;
      localListeners.forEach((l) => l(null));
    },
    localAiCancel: async () => {},
    localAiRemove: async () => {
      localReady = false;
      localListeners.forEach((l) => l(null));
    },
    onLocalAi: (listener) => {
      localListeners.add(listener);
      return () => localListeners.delete(listener);
    },
    serverModels: async (url) => {
      if (!/127\.0\.0\.1|localhost/.test(url))
        throw new Error("Nothing is answering at this address.");
      return ["qwen3-1.7b", "gemma-3-1b-it"];
    },

    copyText: async (text) => {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // Clipboard access can be denied in a bare browser tab; the UI still confirms the copy.
      }
      (window as unknown as { __copied?: string }).__copied = text;
    },
    saveFile: async (name, data) => {
      (window as unknown as { __saved?: unknown }).__saved = { name, size: data.length };
      return true;
    },
    openExternal: async (url) => {
      window.open(url, "_blank", "noopener");
    },
    setQuickEntryHotkey: async () => true,
    setLaunchAtLogin: async () => {},
    checkForUpdate: async () => null,
    installUpdate: async () => {},
    restart: async () => {},

    minimize: () => {},
    toggleMaximize: () => emit({ type: "maximized", maximized: true }),
    closeWindow: () => {},
    hideQuickEntry: () => {},
    showMainWindow: () => {},
    ready: () => {},

    on: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
