import type { LineResult, Quote } from "@numy/engine";
import { priceStatus } from "../state/prices";

const MARKET: Record<NonNullable<Quote["market"]>, string> = {
  open: "market open",
  closed: "market closed",
  delayed: "delayed",
  "24h": "trades around the clock",
  daily: "daily reference rate",
};

/** `2 min ago`, `3 h ago`, or a date for anything older than a day. */
export function ago(ts: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - ts) / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return new Date(ts).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function clock(ts: number): string {
  return new Date(ts).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function symbolOf(key: string): string {
  const [kind, symbol] = key.split(":");
  return kind === "FX" ? `USD/${symbol}` : symbol;
}

/** Hover card for a result: full precision, and for live values the source and timestamp. */
export function ResultTip({ result }: { result: LineResult }) {
  const reading = result.reading && (
    <div class="tip-read">
      Read by AI as <b>{result.reading}</b>
    </div>
  );
  if (result.kind === "error")
    return (
      <div>
        <span>{result.message}</span>
        {reading}
      </div>
    );
  if (result.kind === "pending")
    return (
      <div>
        <span>Waiting for live prices…</span>
        {reading}
      </div>
    );
  if (result.kind === "empty") return <span>{result.note}</span>;
  const live = result.live ?? [];
  return (
    <div>
      <div class="tip-main">
        {result.approx ? "≈ " : ""}
        {result.full ?? result.text}
      </div>
      {live.length > 0 && <div class="tip-sep" />}
      {live.length > 0 && (
        <div class="tip-rows">
          {live.map(({ key, quote }) => (
            <div class="tip-row" key={key}>
              <b>{quote.name ?? symbolOf(key)}</b>
              <span>
                {quote.source} · {clock(quote.ts)} ({ago(quote.ts)})
                {quote.market ? ` · ${MARKET[quote.market]}` : ""}
                {quote.stale ? " · out of date" : ""}
              </span>
            </div>
          ))}
        </div>
      )}
      {reading}
      {result.stale && (
        <div class="tip-warn">
          {priceStatus.value.offline ? "Offline" : "Not refreshed"} — showing the last saved price.
        </div>
      )}
      <div class="tip-hint">Click to copy</div>
    </div>
  );
}
