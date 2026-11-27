import { render } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { actions } from "./actions";
import { backend } from "./backend";
import { Footer } from "./components/Footer";
import { Keypad } from "./components/Keypad";
import { Overlays } from "./components/Overlays";
import { About, Settings, ShortcutSheet } from "./components/Settings";
import { Sidebar } from "./components/Sidebar";
import { SourceBanner } from "./components/SourceBanner";
import { TitleBar } from "./components/TitleBar";
import { Editor } from "./editor/Editor";
import { matches, SHORTCUTS } from "./lib/shortcuts";
import { applyPlatformClass, inTauri } from "./platform";
import { runSelfTest } from "./selftest";
import { refreshKey } from "./state/assist";
import { currentDoc, docsReady, flushSaves, initDocs, syncFromDisk } from "./state/docs";
import { initPrices, retryMarketQuotes, startAutoRefresh } from "./state/prices";
import { bindAppearance, loadSettings, settings } from "./state/settings";
import { loadTickers } from "./state/tickers";
import { maximized, menu, panel } from "./state/ui";
import { startUpdateChecks } from "./state/updates";
import "./styles/app.css";

function App() {
  const s = settings.value;

  useEffect(() => startAutoRefresh(s.refreshSeconds), [s.refreshSeconds]);
  // A different choice of stock source: ask again for share and index prices. (Not at start-up:
  // the sheet asks for what it needs by itself.)
  const started = useRef(false);
  useEffect(() => {
    if (started.current) void retryMarketQuotes();
    started.current = true;
  }, [s.stockProvider, s.allowUnofficialStocks]);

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
          <div>{s.keypadOpen && hasDoc && <Keypad />}</div>
          <Footer />
        </main>
      </div>
      {panel.value === "settings" && <Settings />}
      {panel.value === "shortcuts" && <ShortcutSheet />}
      {panel.value === "about" && <About />}
      <Overlays />
    </div>
  );
}

/** What each shortcut in the table does. */
const HANDLERS: Record<string, () => void> = {
  newSheet: actions.newSheet,
  search: actions.search,
  nextSheet: () => actions.stepSheet(1),
  prevSheet: () => actions.stepSheet(-1),
  exportSheet: actions.exportMenu,
  copyResult: actions.copyResult,
  copyLine: () => void actions.copyLineWithResult(),
  copySheet: () => void actions.copySheet(),
  refresh: () => void actions.refreshPrices(),
  toggleSidebar: actions.toggleSidebar,
  toggleKeypad: actions.toggleKeypad,
  zoomIn: () => actions.zoom(1),
  zoomOut: () => actions.zoom(-1),
  zoomReset: () => actions.zoom(0),
  settings: () => actions.openSettings(),
  shortcuts: actions.openShortcuts,
};

function onKeyDown(event: KeyboardEvent) {
  if (event.defaultPrevented || menu.value) return;
  for (const shortcut of SHORTCUTS) {
    const run = HANDLERS[shortcut.id];
    if (run && matches(event, shortcut.keys)) {
      event.preventDefault();
      run();
      return;
    }
  }
}

async function start() {
  applyPlatformClass();
  bindAppearance();
  await loadSettings();
  await initPrices();
  // Whether AI assist has a key to work with; without one it stays entirely off.
  await refreshKey();
  await initDocs();

  backend.on((event) => {
    if (event.type === "maximized") maximized.value = event.maximized;
    else if (event.type === "window-focus") {
      if (event.focused) void syncFromDisk();
      else void flushSaves();
    } else if (event.type === "menu") {
      // Items of the macOS menu bar and the tray menu.
      if (event.id === "settings") actions.openSettings();
      else if (event.id === "about") actions.openAbout();
      else if (event.id === "shortcuts") actions.openShortcuts();
      else if (event.id === "new-sheet") actions.newSheet();
      else if (event.id === "check-updates") void actions.checkForUpdate(true);
    }
  });
  window.addEventListener("beforeunload", () => void flushSaves());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushSaves();
  });
  // Capture phase, so shortcuts work wherever the focus is — including inside the editor.
  document.addEventListener("keydown", onKeyDown, true);
  // The context menu belongs to the app, not the webview.
  document.addEventListener("contextmenu", (e) => {
    if (!(e.target as HTMLElement).closest?.(".cm-content, input, textarea")) e.preventDefault();
  });

  render(<App />, document.getElementById("app")!);
  await document.fonts.ready;
  backend.ready();
  // Half a megabyte of company names: fetched once the window is up.
  setTimeout(() => void loadTickers(), 150);
  if (inTauri) {
    // Under test the plan decides when to look for an update; otherwise the app does.
    const testing = await runSelfTest();
    if (!testing) startUpdateChecks();
  }
}

void start();
