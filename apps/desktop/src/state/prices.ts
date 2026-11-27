import { signal } from "@preact/signals";
import type { PriceBook, QuoteState } from "@numy/engine";
import { backend } from "../backend";
import { settings } from "./settings";

// The UI's copy of live quotes. The engine reads it synchronously (typing never waits on the
// network); fetching happens here in the background and bumps `pricesTick` when anything changes.

const quotes = new Map<string, QuoteState>();
const versions = new Map<string, number>();
let counter = 0;

/** Bumped whenever a quote changes; editors re-evaluate their live lines. */
export const pricesTick = signal(0);

export interface PriceStatus {
  /** When quotes were last fetched successfully, epoch ms. */
  updated: number | null;
  /** The last fetch could not reach the network. */
  offline: boolean;
  loading: boolean;
}
export const priceStatus = signal<PriceStatus>({ updated: null, offline: false, loading: false });

export const priceBook: PriceBook = {
  get: (key) => quotes.get(key),
  version: (key) => versions.get(key) ?? 0,
};

function apply(batch: Record<string, QuoteState>) {
  let changed = false;
  for (const [key, next] of Object.entries(batch)) {
    if (JSON.stringify(quotes.get(key)) === JSON.stringify(next)) continue;
    quotes.set(key, next);
    versions.set(key, ++counter);
    changed = true;
  }
  if (changed) pricesTick.value++;
}

/** Keys the open sheet uses; these are what a refresh re-fetches. */
let watched = new Set<string>();
const queued = new Set<string>();
const inflight = new Set<string>();
/** Keys the shell has been asked about since launch. */
const asked = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | undefined;

const isMarket = (key: string) => key.startsWith("STOCK:") || key.startsWith("INDEX:");

/**
 * Fetch quotes. Currency and crypto rates go in one request and share prices in another, so a
 * slow stock source never holds up an exchange rate.
 */
async function fetchNow(keys: string[], force: boolean) {
  const rates = keys.filter((key) => !isMarket(key));
  const market = keys.filter(isMarket);
  await Promise.all([fetchBatch(rates, force, "rates"), fetchBatch(market, force, "market")]);
}

let loading = 0;
/**
 * Whether the last request of each kind failed to reach its source. Exchange rates decide
 * whether the app calls itself offline: a stock source that is down on its own is not "offline".
 */
const unreachable: { rates?: boolean; market?: boolean } = {};

async function fetchBatch(keys: string[], force: boolean, kind: "rates" | "market") {
  if (keys.length === 0) return;
  keys.forEach((k) => {
    inflight.add(k);
    asked.add(k);
  });
  loading++;
  priceStatus.value = { ...priceStatus.value, loading: true };
  let updated = priceStatus.value.updated;
  try {
    const s = settings.value;
    const batch = await backend.fetchQuotes(keys, force, {
      stockProvider: s.stockProvider,
      allowUnofficial: s.allowUnofficialStocks,
    });
    apply(batch.quotes);
    unreachable[kind] = batch.offline;
    if (!batch.offline) updated = Date.now();
  } catch {
    // The shell could not be reached at all: leave what we have and say so.
    const missing: Record<string, QuoteState> = {};
    for (const key of keys) if (!quotes.has(key)) missing[key] = { error: "unavailable" };
    apply(missing);
    unreachable[kind] = true;
  } finally {
    keys.forEach((k) => inflight.delete(k));
    loading--;
    const offline = unreachable.rates ?? unreachable.market ?? false;
    priceStatus.value = { updated, offline, loading: loading > 0 };
  }
}

/** Ask for quotes a sheet is waiting on. Requests made in the same tick go out as one batch. */
export function requestQuotes(keys: string[]) {
  for (const key of keys) if (!inflight.has(key)) queued.add(key);
  if (queued.size === 0 || flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = undefined;
    const batch = [...queued];
    queued.clear();
    void fetchNow(batch, false);
  }, 30);
}

export function watchQuotes(keys: string[]) {
  watched = new Set(keys);
  // Quotes saved by an earlier run are on screen at once; bring them up to date on first use
  // instead of leaving them until the next timed refresh.
  const unasked = keys.filter((key) => !asked.has(key));
  if (unasked.length) requestQuotes(unasked);
}

/** Re-fetch everything the open sheet uses. `force` skips the shell's freshness window. */
export function refreshQuotes(force = false) {
  return fetchNow([...watched], force);
}

/** The choice of stock source changed: ask again for everything that had no source or failed. */
export function retryMarketQuotes() {
  const retry = [...watched].filter((key) => {
    const q = quotes.get(key);
    return isMarket(key) && (!q || "error" in q || q.stale);
  });
  return fetchNow(retry, true);
}

/** Show what was cached on disk straight away; a refresh follows once a sheet asks for quotes. */
export async function initPrices() {
  try {
    apply(await backend.cachedQuotes());
  } catch {
    // No cache yet.
  }
}

let timer: ReturnType<typeof setInterval> | undefined;

/** Refresh on an interval, but only while the window is visible and focused. */
export function startAutoRefresh(seconds: number) {
  clearInterval(timer);
  if (seconds <= 0) return;
  timer = setInterval(() => {
    if (document.visibilityState === "visible" && document.hasFocus() && watched.size > 0)
      void refreshQuotes();
  }, seconds * 1000);
}
