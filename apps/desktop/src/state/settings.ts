import { computed, effect, signal } from "@preact/signals";
import { CURRENCIES, DEFAULT_SETTINGS, type EngineSettings } from "@muny/engine";
import { backend } from "../backend";

export type KeypadLayout = "basic" | "scientific" | "programmer";

export const LLM_MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", hint: "Most capable" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", hint: "Balanced" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", hint: "Fastest" },
] as const;

/** Where plain-English lines are translated. */
export const LLM_PROVIDERS = [
  { id: "builtin", label: "Built-in (free)" },
  { id: "server", label: "LM Studio or Ollama" },
  { id: "anthropic", label: "Anthropic API" },
] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number]["id"];
export const DEFAULT_SERVER_URL = "http://127.0.0.1:1234/v1";

export const STOCK_PROVIDERS = [
  { id: "auto", label: "Automatic" },
  { id: "finnhub", label: "Finnhub (your key)" },
  { id: "twelvedata", label: "Twelve Data (your key)" },
  { id: "alphavantage", label: "Alpha Vantage (your key)" },
] as const;

export interface AppSettings {
  theme: "system" | "light" | "dark";
  /** Sheet text size in px. */
  fontSize: number;
  engine: EngineSettings;
  /** Seconds between live-price refreshes while the window is focused. 0 turns it off. */
  refreshSeconds: number;
  stockProvider: (typeof STOCK_PROVIDERS)[number]["id"];
  /**
   * Use Yahoo Finance's unofficial public endpoint for shares and indices. On by default (the
   * user's decision), so that tickers work with no setup; a saved provider key takes precedence.
   */
  allowUnofficialStocks: boolean;
  /** The notice about stock prices (feed failing, or no source at all) was dismissed. */
  stockPromptDismissed: boolean;
  llmEnabled: boolean;
  llmProvider: LlmProvider;
  /** The Anthropic model. */
  llmModel: string;
  /** A local server's OpenAI-compatible address, and the model chosen on it. */
  llmServerUrl: string;
  llmServerModel: string;
  quickEntryHotkey: string;
  launchAtLogin: boolean;
  /** Keep running in the menu bar / tray when the window is closed. */
  keepInTray: boolean;
  autoUpdate: boolean;
  sidebarOpen: boolean;
  keypadOpen: boolean;
  keypadLayout: KeypadLayout;
  lastDoc: string | null;
  /** The first-run sheet has been created. */
  onboarded: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: "dark",
  fontSize: 15,
  engine: DEFAULT_SETTINGS,
  refreshSeconds: 60,
  stockProvider: "auto",
  allowUnofficialStocks: true,
  stockPromptDismissed: false,
  llmEnabled: true,
  llmProvider: "builtin",
  llmModel: "claude-opus-5-5",
  llmServerUrl: DEFAULT_SERVER_URL,
  llmServerModel: "",
  quickEntryHotkey: "Alt+Shift+N",
  launchAtLogin: false,
  keepInTray: true,
  autoUpdate: true,
  sidebarOpen: true,
  keypadOpen: false,
  keypadLayout: "basic",
  lastDoc: null,
  onboarded: false,
};

const oneOf = <T>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;
const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
const int = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : fallback;

/** Coerce whatever was on disk into valid settings; anything unrecognised falls back to defaults. */
export function sanitizeSettings(raw: unknown): AppSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const e = (r.engine && typeof r.engine === "object" ? r.engine : {}) as Record<string, unknown>;
  const d = DEFAULT_APP_SETTINGS;
  const decimalSep = oneOf(e.decimalSep, [".", ","] as const, d.engine.decimalSep);
  let thousandsSep = oneOf(
    e.thousandsSep,
    [",", ".", " ", "'", ""] as const,
    d.engine.thousandsSep,
  );
  // The two separators can never be the same character.
  if (thousandsSep === decimalSep) thousandsSep = decimalSep === "," ? "." : ",";
  const currency = typeof e.defaultCurrency === "string" ? e.defaultCurrency.toUpperCase() : "";
  return {
    theme: oneOf(r.theme, ["system", "light", "dark"] as const, d.theme),
    fontSize: int(r.fontSize, 12, 24, d.fontSize),
    engine: {
      decimals:
        e.decimals === "auto"
          ? "auto"
          : int(e.decimals, 0, 12, -1) === -1
            ? "auto"
            : int(e.decimals, 0, 12, 2),
      rounding: oneOf(e.rounding, ["half-up", "half-even"] as const, d.engine.rounding),
      thousandsSep,
      decimalSep,
      defaultCurrency:
        CURRENCIES.has(currency) && !CURRENCIES.get(currency)!.crypto
          ? currency
          : d.engine.defaultCurrency,
      angleUnit: oneOf(e.angleUnit, ["rad", "deg"] as const, d.engine.angleUnit),
      timeFormat: oneOf(e.timeFormat, ["12h", "24h"] as const, d.engine.timeFormat),
      cssBasePx: int(e.cssBasePx, 4, 64, d.engine.cssBasePx),
      cssPpi: int(e.cssPpi, 48, 600, d.engine.cssPpi),
    },
    refreshSeconds: r.refreshSeconds === 0 ? 0 : int(r.refreshSeconds, 15, 3600, d.refreshSeconds),
    stockProvider: oneOf(
      r.stockProvider,
      STOCK_PROVIDERS.map((p) => p.id),
      d.stockProvider,
    ),
    allowUnofficialStocks: bool(r.allowUnofficialStocks, d.allowUnofficialStocks),
    stockPromptDismissed: bool(r.stockPromptDismissed, d.stockPromptDismissed),
    llmEnabled: bool(r.llmEnabled, d.llmEnabled),
    llmProvider: oneOf(
      r.llmProvider,
      LLM_PROVIDERS.map((p) => p.id),
      d.llmProvider,
    ),
    llmModel: oneOf(r.llmModel, LLM_MODELS.map((m) => m.id) as string[], d.llmModel),
    llmServerUrl:
      typeof r.llmServerUrl === "string" && r.llmServerUrl.trim()
        ? r.llmServerUrl.trim().slice(0, 200)
        : d.llmServerUrl,
    llmServerModel:
      typeof r.llmServerModel === "string" ? r.llmServerModel.slice(0, 200) : d.llmServerModel,
    quickEntryHotkey:
      typeof r.quickEntryHotkey === "string" ? r.quickEntryHotkey.slice(0, 40) : d.quickEntryHotkey,
    launchAtLogin: bool(r.launchAtLogin, d.launchAtLogin),
    keepInTray: bool(r.keepInTray, d.keepInTray),
    autoUpdate: bool(r.autoUpdate, d.autoUpdate),
    sidebarOpen: bool(r.sidebarOpen, d.sidebarOpen),
    keypadOpen: bool(r.keypadOpen, d.keypadOpen),
    keypadLayout: oneOf(
      r.keypadLayout,
      ["basic", "scientific", "programmer"] as const,
      d.keypadLayout,
    ),
    lastDoc: typeof r.lastDoc === "string" ? r.lastDoc : null,
    onboarded: bool(r.onboarded, d.onboarded),
  };
}

export const settings = signal<AppSettings>(DEFAULT_APP_SETTINGS);
export const settingsLoaded = signal(false);

const systemDark = signal(matchMedia("(prefers-color-scheme: dark)").matches);
matchMedia("(prefers-color-scheme: dark)").addEventListener(
  "change",
  (e) => (systemDark.value = e.matches),
);

export const resolvedTheme = computed<"light" | "dark">(() => {
  // ?theme= lets tests and screenshots pin a theme.
  const forced = new URLSearchParams(location.search).get("theme");
  if (forced === "light" || forced === "dark") return forced;
  const theme = settings.value.theme;
  return theme === "system" ? (systemDark.value ? "dark" : "light") : theme;
});

export function update(patch: Partial<AppSettings>) {
  settings.value = { ...settings.value, ...patch };
}

export function updateEngine(patch: Partial<EngineSettings>) {
  settings.value = sanitizeSettings({
    ...settings.value,
    engine: { ...settings.value.engine, ...patch },
  });
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

export async function loadSettings() {
  try {
    settings.value = sanitizeSettings(await backend.loadSettings());
  } catch {
    settings.value = DEFAULT_APP_SETTINGS;
  }
  settingsLoaded.value = true;
  // Persist every later change, debounced.
  let first = true;
  effect(() => {
    const value = settings.value;
    if (first) {
      first = false;
      return;
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void backend.saveSettings(value).catch(() => {}), 250);
  });
}

/** Read the settings again (another window may have changed them) without saving anything. */
export async function reloadSettings() {
  try {
    settings.value = sanitizeSettings(await backend.loadSettings());
  } catch {
    // Keep what we have.
  }
}

/** Reflect theme and sheet size on the document. */
export function bindAppearance() {
  effect(() => {
    document.documentElement.dataset.theme = resolvedTheme.value;
    document.documentElement.style.setProperty("--sheet-size", `${settings.value.fontSize}px`);
  });
}
