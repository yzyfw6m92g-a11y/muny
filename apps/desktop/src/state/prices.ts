import { signal } from "@preact/signals";
import type { PriceBook, QuoteState } from "@muny/engine";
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
/** For each share or index, how many refreshes in a row left its price out of date or missing. */
const misses = new Map<string, number>();
/**
 * The source for shares and indices has failed for the same price more than once running. One
 * miss is a blip and is shown only as an out-of-date marker; a second is worth telling the
 * user about.
 */
export const marketTrouble = signal(false);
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
    if (kind === "market") {
      for (const key of keys) {
        const quote = batch.quotes[key];
        const missed =
          !quote || ("error" in quote ? quote.error === "unavailable" : quote.stale === true);
        if (missed) misses.set(key, (misses.get(key) ?? 0) + 1);
        else misses.delete(key);
      }
      marketTrouble.value = [...misses.values()].some((count) => count >= 2);
    }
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
    // Anything another request picked up in the meantime is already on its way.
    const batch = [...queued].filter((key) => !inflight.has(key));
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

/**
 * The choice of stock source changed: ask again for every share and index on the sheet. A
 * source that was switched off must stop showing prices at once, and one that was switched on
 * must start.
 */
export function retryMarketQuotes() {
  misses.clear();
  marketTrouble.value = false;
  // Forget every "no price" answer too. A line stops at the first price it cannot get, so the
  // prices after it were never asked for; once forgotten, each is asked for as its line is
  // calculated again.
  let forgot = false;
  for (const [key, state] of quotes) {
    if (!state || !isMarket(key) || !("error" in state)) continue;
    quotes.delete(key);
    versions.set(key, ++counter);
    asked.delete(key);
    forgot = true;
  }
  if (forgot) pricesTick.value++;
  return fetchNow([...watched].filter(isMarket), true);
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
