import { actions } from "../actions";
import { settings, update } from "../state/settings";
import { needsSource } from "../state/ui";

/**
 * Shown when a sheet asks for a share or index price and no source has been chosen. Currencies
 * and crypto work without any choice; shares do not, because no keyless source both works and
 * permits this use. The user decides.
 */
export function SourceBanner() {
  const s = settings.value;
  if (needsSource.value === 0 || s.stockPromptDismissed || s.allowUnofficialStocks) return null;
  return (
    <div class="banner" role="region" aria-label="Stock prices need a source">
      <span>
        <b>Stock and index prices need a source.</b> Add a free API key from a data provider, or use
        Yahoo Finance’s public feed: no key, but it is unofficial and Yahoo’s terms don’t permit
        automated access without permission.
      </span>
      <button type="button" class="btn btn-primary" onClick={() => actions.openSettings("data")}>
        Add a key…
      </button>
      <button type="button" class="btn" onClick={() => update({ allowUnofficialStocks: true })}>
        Use Yahoo’s feed
      </button>
      <button
        type="button"
        class="btn btn-quiet"
        onClick={() => update({ stockPromptDismissed: true })}
      >
        Not now
      </button>
    </div>
  );
}
