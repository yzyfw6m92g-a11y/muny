import { actions } from "../actions";
import { marketTrouble, priceStatus } from "../state/prices";
import { settings, update } from "../state/settings";
import { needsSource } from "../state/ui";

/**
 * A quiet notice about share and index prices, shown only when something needs saying.
 *
 * Shares and indices work with no setup, through Yahoo Finance's public feed. That feed is
 * unofficial and can stop answering. When it does, results fall back to the last saved price,
 * marked as out of date; if it keeps failing, this suggests a provider with a key. It also
 * speaks up when the feed has been switched off and no key is saved, since then there is no
 * source at all.
 */
export function SourceBanner() {
  const s = settings.value;
  if (s.stockPromptDismissed) return null;
  const dismiss = (
    <button
      type="button"
      class="btn btn-quiet"
      onClick={() => update({ stockPromptDismissed: true })}
    >
      Not now
    </button>
  );

  if (needsSource.value > 0) {
    return (
      <div class="banner" role="region" aria-label="Stock prices are switched off">
        <span>
          <b>Stock and index prices are switched off.</b> Turn the built-in feed back on, or add a
          free API key from a data provider.
        </span>
        <button
          type="button"
          class="btn btn-primary"
          onClick={() => update({ allowUnofficialStocks: true })}
        >
          Turn on
        </button>
        <button type="button" class="btn" onClick={() => actions.openSettings("data")}>
          Add a key…
        </button>
        {dismiss}
      </div>
    );
  }

  // Offline is its own, plainer story, told in the footer.
  if (marketTrouble.value && !priceStatus.value.offline) {
    return (
      <div class="banner" role="region" aria-label="Stock prices could not be updated">
        <span>
          <b>Stock and index prices could not be updated.</b> The built-in feed is unofficial and
          sometimes stops answering; saved prices are shown, marked as out of date. A free API key
          from a data provider is more dependable.
        </span>
        <button type="button" class="btn btn-primary" onClick={() => actions.openSettings("data")}>
          Add a key…
        </button>
        {dismiss}
      </div>
    );
  }
  return null;
}
