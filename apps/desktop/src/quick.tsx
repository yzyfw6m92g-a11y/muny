import { evaluateSheet, type LineResult } from "@numy/engine";
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { backend } from "./backend";
import { applyPlatformClass, shortcutLabel } from "./platform";
import {
  initPrices,
  priceBook,
  pricesTick,
  refreshQuotes,
  requestQuotes,
  watchQuotes,
} from "./state/prices";
import { bindAppearance, reloadSettings, settings } from "./state/settings";
import "./styles/app.css";

// Quick entry: a one-line calculator that a global shortcut brings up over any app.
// Enter copies the answer and puts the window away; Escape just puts it away.

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

function evaluate(text: string): LineResult | undefined {
  const line = text.split("\n")[0];
  if (!line.trim()) return undefined;
  const result = evaluateSheet(line, {
    settings: settings.value.engine,
    now: Date.now(),
    timeZone: zone,
    prices: priceBook,
  });
  if (result.needed.length) requestQuotes(result.needed);
  watchQuotes(result.liveKeys);
  return result.lines[0];
}

function Quick() {
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Re-evaluate when prices arrive or settings change.
  void pricesTick.value;
  const result = evaluate(text);

  const dismiss = () => {
    setText("");
    setCopied(false);
    backend.hideQuickEntry();
  };

  useEffect(() => {
    input.current?.focus();
    return backend.on((event) => {
      if (event.type !== "quick-shown") return;
      void reloadSettings();
      // Whatever is still in the field from last time gets current prices.
      void refreshQuotes();
      setCopied(false);
      input.current?.focus();
      input.current?.select();
    });
  }, []);

  const value = result?.kind === "value" ? result.text : undefined;
  return (
    <div class="quick-box">
      <div class="quick-row">
        <span class="app-mark" aria-hidden="true" />
        <input
          ref={input}
          class="quick-input"
          type="text"
          aria-label="Calculation"
          placeholder="Type a calculation"
          spellcheck={false}
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          value={text}
          onInput={(e) => {
            setText(e.currentTarget.value);
            setCopied(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              dismiss();
            } else if (e.key === "Enter" && value) {
              e.preventDefault();
              void backend.copyText(value).then(() => {
                setCopied(true);
                // Long enough to see the confirmation, short enough not to be in the way.
                setTimeout(dismiss, 420);
              });
            }
          }}
        />
        <output class={`quick-result${value ? "" : " is-muted"}`} aria-live="polite">
          {copied
            ? "Copied"
            : (value ??
              (result?.kind === "error"
                ? result.message
                : result?.kind === "pending"
                  ? "Fetching prices…"
                  : ""))}
        </output>
      </div>
      <div class="quick-hint">
        <span>
          <kbd>{shortcutLabel("Enter")}</kbd> copy the answer
        </span>
        <span>
          <kbd>{shortcutLabel("Esc")}</kbd> close
        </span>
      </div>
    </div>
  );
}

async function start() {
  applyPlatformClass();
  bindAppearance();
  await reloadSettings();
  await initPrices();
  render(<Quick />, document.getElementById("app")!);
  await document.fonts.ready;
  backend.ready();
}

void start();
