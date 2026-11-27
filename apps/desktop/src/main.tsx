import { render } from "preact";
import { useEffect } from "preact/hooks";
import { actions } from "./actions";
import { backend } from "./backend";
import { Footer } from "./components/Footer";
import { Overlays } from "./components/Overlays";
import { Sidebar } from "./components/Sidebar";
import { SourceBanner } from "./components/SourceBanner";
import { TitleBar } from "./components/TitleBar";
import { Editor } from "./editor/Editor";
import { applyPlatformClass, inTauri } from "./platform";
import { runSelfTest } from "./selftest";
import { currentDoc, docsReady, flushSaves, initDocs, syncFromDisk } from "./state/docs";
import { initPrices, retryMarketQuotes, startAutoRefresh } from "./state/prices";
import { bindAppearance, loadSettings, settings } from "./state/settings";
import { loadTickers } from "./state/tickers";
import { maximized } from "./state/ui";
import "./styles/app.css";

function App() {
  const s = settings.value;

  useEffect(() => startAutoRefresh(s.refreshSeconds), [s.refreshSeconds]);
  // A different choice of stock source: ask again for the prices that were waiting on it.
  useEffect(() => void retryMarketQuotes(), [s.stockProvider, s.allowUnofficialStocks]);

  if (!docsReady.value) return <div class="app" />;
  const hasDoc = currentDoc.value !== null;
  return (
    <div class="app">
      <TitleBar />
      <div class="body">
        {s.sidebarOpen && <Sidebar />}
        <main class="main">
          <div>
            <SourceBanner />
          </div>
          {hasDoc ? (
            <Editor />
          ) : (
            <div class="empty">
              <h2>No sheet open</h2>
              <p>A sheet is a page of calculations. Each line gets its answer on the right.</p>
              <button type="button" class="btn btn-primary" onClick={actions.newSheet}>
                New sheet
              </button>
            </div>
          )}
          <div />
          <Footer />
        </main>
      </div>
      <Overlays />
    </div>
  );
}

async function start() {
  applyPlatformClass();
  bindAppearance();
  await loadSettings();
  await initPrices();
  await initDocs();

  backend.on((event) => {
    if (event.type === "maximized") maximized.value = event.maximized;
    else if (event.type === "window-focus") {
      if (event.focused) void syncFromDisk();
      else void flushSaves();
    }
  });
  window.addEventListener("beforeunload", () => void flushSaves());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushSaves();
  });
  // The context menu belongs to the app, not the webview.
  document.addEventListener("contextmenu", (e) => {
    if (!(e.target as HTMLElement).closest?.(".cm-content, input, textarea")) e.preventDefault();
  });

  render(<App />, document.getElementById("app")!);
  await document.fonts.ready;
  backend.ready();
  // Half a megabyte of company names: fetched once the window is up.
  setTimeout(() => void loadTickers(), 150);
  if (inTauri) void runSelfTest();
}

void start();
