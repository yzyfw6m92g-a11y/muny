import { signal } from "@preact/signals";

// The bundled list of US-listed symbols and company names (scripts/gen-tickers.mjs). It powers
// autocomplete ("nvid…" → NVDA) and tells a real ticker from a word that is merely in capitals.
// It is half a megabyte, so it loads after the first paint.

export type TickerEntry = [symbol: string, name: string];

let symbols: Set<string> | undefined;
/** Entries by the first two letters of the symbol and of each word in the name. */
const index = new Map<string, TickerEntry[]>();

/** Bumped when the list has loaded; cached results that depended on it are re-evaluated. */
export const tickersEpoch = signal(0);

export function isKnownTicker(symbol: string): boolean {
  // Until the list is here, give capitals the benefit of the doubt.
  return symbols ? symbols.has(symbol) : true;
}

/** Entries whose symbol or name could match what has been typed (at least two characters). */
export function tickerCandidates(typed: string): TickerEntry[] {
  return index.get(typed.slice(0, 2).toLowerCase()) ?? [];
}

function build(list: TickerEntry[]) {
  symbols = new Set();
  const seen = new Set<string>();
  for (const entry of list) {
    const [symbol, name] = entry;
    symbols.add(symbol);
    seen.clear();
    for (const word of [symbol, ...name.split(/[^\p{L}\p{N}]+/u)]) {
      if (word.length < 2) continue;
      const key = word.slice(0, 2).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const bucket = index.get(key);
      if (bucket) bucket.push(entry);
      else index.set(key, [entry]);
    }
  }
}

export async function loadTickers() {
  try {
    const response = await fetch("/data/tickers.json");
    if (!response.ok) return;
    build((await response.json()) as TickerEntry[]);
    tickersEpoch.value++;
  } catch {
    // Without the list, autocomplete simply offers no company names.
  }
}
