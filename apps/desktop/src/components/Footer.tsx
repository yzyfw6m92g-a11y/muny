import { actions } from "../actions";
import { backend } from "../backend";
import { priceStatus } from "../state/prices";
import { footerTotal, hideTooltip, liveCount, showToast, showTooltip } from "../state/ui";
import { hint } from "./Icon";
import { ago } from "./ResultTip";

/** Live-price status on the left; the total of the selection or current block on the right. */
export function Footer() {
  const hasLive = liveCount.value > 0;
  const status = priceStatus.value;
  const total = footerTotal.value;
  const state = !hasLive ? "is-idle" : status.offline ? "is-offline" : "";
  const label = !hasLive
    ? "No live prices on this sheet"
    : status.loading && !status.updated
      ? "Fetching prices…"
      : status.offline
        ? "Offline — showing saved prices"
        : status.updated
          ? `Prices updated ${ago(status.updated)}`
          : "Live prices";
  return (
    <footer class="footer">
      <button
        type="button"
        class={`footer-status ${state}`}
        onClick={() => void actions.refreshPrices()}
        onMouseEnter={(e) =>
          showTooltip(
            e.currentTarget,
            <div>
              <div>{hint("Refresh prices", "Mod+R")}</div>
              <div class="tip-hint">Prices may be delayed. Not investment advice.</div>
            </div>,
            "top",
          )
        }
        onMouseLeave={hideTooltip}
      >
        <span class="dot" aria-hidden="true" />
        {label}
      </button>
      <span class="footer-spacer" />
      {total && (
        <button
          type="button"
          class="footer-total"
          aria-label={`${total.label} total of ${total.count} lines: ${total.text}. Click to copy.`}
          onClick={() => {
            void backend.copyText(total.text);
            showToast(`Copied ${total.text}`);
          }}
          onMouseEnter={(e) =>
            showTooltip(
              e.currentTarget,
              <div>
                <div class="tip-main">{total.full}</div>
                <div class="tip-hint">
                  Sum of {total.count} lines in the {total.label.toLowerCase()} · click to copy
                </div>
              </div>,
              "top",
            )
          }
          onMouseLeave={hideTooltip}
        >
          {total.label} total <b>{total.text}</b>
        </button>
      )}
    </footer>
  );
}
