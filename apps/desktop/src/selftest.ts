import { invoke } from "@tauri-apps/api/core";
import type { EngineSettings } from "@muny/engine";
import { actions } from "./actions";
import { backend } from "./backend";
import type { ExportFormat } from "./lib/export";
import { editor } from "./editor/Editor";
import { platform } from "./platform";
import { assistReport, hasKey, refreshKey } from "./state/assist";
import {
  createDoc,
  currentDoc,
  deleteDoc,
  docs,
  duplicateDoc,
  flushSaves,
  openDoc,
  refreshDocs,
  renameDoc,
  togglePin,
} from "./state/docs";
import { priceStatus, refreshQuotes } from "./state/prices";
import { settings, update, updateEngine, type AppSettings } from "./state/settings";
import { panel, settingsTab, type Panel } from "./state/ui";

// The UI half of self-test mode (see src-tauri/src/selftest.rs): run the steps of a plan
// against the real app and write down what happened.

type Step =
  | { do: "sheet"; name: string; text: string }
  | { do: "open"; name: string }
  | { do: "waitPrices"; ms?: number }
  /** Re-fetch every price the sheet uses, as the manual refresh shortcut does. */
  | { do: "refresh" }
  | { do: "results"; file: string }
  | { do: "snapshot"; file: string }
  | { do: "chrome"; file: string }
  | { do: "settings"; patch?: Partial<AppSettings>; engine?: Partial<EngineSettings> }
  | { do: "panel"; name: Panel; tab?: string }
  | { do: "click"; selector: string }
  | { do: "type"; text: string }
  | { do: "line"; n: number }
  /** Sheets: what the sidebar's menu does. */
  | { do: "doc"; op: "new" | "rename" | "duplicate" | "pin" | "delete"; name?: string; to?: string }
  /** Search every sheet and write down the hits. */
  | { do: "search"; query: string; file: string }
  /** Write down the list of sheets as the sidebar has it. */
  | { do: "docs"; file: string }
  /** Export the open sheet (the file lands in out/exports). */
  | { do: "export"; format: ExportFormat }
  /** Copy a result, a line with its result, or the whole sheet, and write down what was copied. */
  | { do: "copy"; what: "result" | "line" | "sheet"; file: string }
  /** Click keys on the keypad by the text on them. */
  | { do: "keys"; layout: "basic" | "scientific" | "programmer"; keys: string[] }
  /**
   * Look for a newer version and install it, as the app does by itself a few seconds after a
   * normal start. Needs the runner's --updates flag; the new version runs from the next launch.
   */
  | { do: "update"; file: string }
  /** Press a key in the sheet, as the keyboard would. */
  | { do: "key"; key: string }
  /** Wait until AI assist has nothing in flight (and typing has been idle long enough). */
  | { do: "waitAssist"; ms?: number }
  /** Time translations with one model: `lines` are asked afresh, one after another. */
  /** Download the built-in AI the way the Download button does, and wait until it is ready. */
  | { do: "localAi"; file: string; ms?: number }
  | {
      do: "latency";
      model: string;
      lines: string[];
      file: string;
      /** Defaults to Anthropic, as before; `builtin` times the model on this computer. */
      provider?: "builtin" | "server" | "anthropic";
      endpoint?: string;
    }
  /** Point at a line's result, as the mouse would, and write down what the hover card says. */
  | { do: "hover"; line: number; file?: string }
  /** Bring up quick entry, type, press Enter; the outcome goes into the `shell` report. */
  | { do: "quick"; text: string; file: string; screen?: string }
  /** Photograph the whole screen, where the system allows it. */
  | { do: "screen"; file: string }
  /**
   * Press the global shortcut for real (Windows only, in SendKeys notation such as `^%+{F9}`)
   * and note whether quick entry came up.
   */
  | { do: "pressHotkey"; keys: string }
  /** Register a global shortcut for quick entry and note whether the system accepted it. */
  | { do: "hotkey"; combo: string }
  /** Close the main window and bring it back: with "keep running" on, it only hides. */
  | { do: "close" }
  /** Turn launch at login on, check, and turn it off again. */
  | { do: "autostart" }
  /** Write down what exists outside the main window, with the notes of the steps above. */
  | { do: "shell"; file: string }
  | { do: "sleep"; ms: number }
  | { do: "exit"; code?: number };

// Waiting happens in the shell: a hidden web view throttles its own timers to a crawl.
const sleep = (ms: number) => invoke<void>("selftest_sleep", { ms });
/** Wait for a few painted frames — or a moment, if the window is hidden and nothing paints. */
const frames = (n = 2) =>
  Promise.race([
    new Promise<void>((resolve) => {
      const step = () => (n-- <= 0 ? resolve() : requestAnimationFrame(step));
      step();
    }),
    sleep(400),
  ]);

async function waitFor(done: () => boolean, ms: number) {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await sleep(100);
  return done();
}

function report() {
  const results = editor.results();
  const lines = editor.text().split("\n");
  return {
    app: { name: __APP_NAME__, version: __APP_VERSION__ },
    platform,
    userAgent: navigator.userAgent,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    takenAt: new Date().toISOString(),
    prices: priceStatus.value,
    assist: { hasKey: hasKey.value, enabled: settings.value.llmEnabled, lines: assistReport() },
    fonts: [...document.fonts]
      .filter((f) => f.status === "loaded")
      .map((f) => `${f.family} ${f.weight} ${f.style}`),
    lines: lines.map((src, i) => {
      const r = results?.lines[i];
      return {
        n: i + 1,
        src,
        kind: r?.kind ?? "missing",
        text: r?.text,
        full: r?.full,
        message: r?.message,
        approx: r?.approx,
        stale: r?.stale,
        language: r?.language,
        reading: r?.reading,
        ghost: document.querySelector(`[data-ghost-line="${i + 1}"]`)?.textContent ?? undefined,
        live: r?.live?.map(({ key, quote }) => ({
          key,
          price: quote.price,
          source: quote.source,
          at: new Date(quote.ts).toISOString(),
          market: quote.market,
          stale: quote.stale,
        })),
      };
    }),
  };
}

type ShellState = { mainVisible?: boolean; launchAtLogin?: boolean | null; ci?: boolean };
const shellState = () => invoke<ShellState>("selftest_shell");

async function run(steps: Step[]) {
  const started = Date.now();
  const log: string[] = [];
  const notes: Record<string, unknown> = {};
  for (const step of steps) {
    // A running log of the steps, so a run that stalls shows where.
    log.push(`${((Date.now() - started) / 1000).toFixed(1)}s ${step.do}`);
    await invoke("selftest_write", { name: "progress.txt", text: log.join("\n") });
    switch (step.do) {
      case "sheet":
        await backend.writeDoc(step.name, step.text);
        await refreshDocs();
        await openDoc(step.name);
        break;
      case "open":
        await openDoc(step.name);
        break;
      case "waitPrices":
        await sleep(300);
        await waitFor(
          () =>
            !priceStatus.value.loading &&
            (editor.results()?.lines.every((l) => l.kind !== "pending") ?? false),
          step.ms ?? 20_000,
        );
        break;
      case "refresh":
        await refreshQuotes(true);
        break;
      case "results":
        await frames();
        await invoke("selftest_write", {
          name: step.file,
          text: JSON.stringify(report(), null, 2),
        });
        break;
      case "snapshot":
        await frames(3);
        await invoke("selftest_snapshot", { name: step.file });
        break;
      case "chrome": {
        const chrome = await invoke("selftest_chrome");
        const bar = document.querySelector(".titlebar")?.getBoundingClientRect();
        const data = { chrome, titlebar: bar ? { top: bar.top, height: bar.height } : null };
        await invoke("selftest_write", { name: step.file, text: JSON.stringify(data, null, 2) });
        break;
      }
      case "settings":
        if (step.patch) update(step.patch);
        if (step.engine) updateEngine(step.engine);
        void settings.value;
        break;
      case "panel":
        if (step.tab) settingsTab.value = step.tab;
        panel.value = step.name;
        // Let the dialog finish fading in before anything is pictured.
        await sleep(450);
        break;
      case "click":
        document.querySelector<HTMLElement>(step.selector)?.click();
        break;
      case "type":
        editor.insert(step.text);
        break;
      case "line":
        editor.goToLine(step.n);
        break;
      case "doc": {
        const name = step.name ?? currentDoc.value ?? "";
        if (step.op === "new") await createDoc(step.name);
        else if (step.op === "rename") await renameDoc(name, step.to ?? name);
        else if (step.op === "duplicate") await duplicateDoc(name);
        else if (step.op === "pin") await togglePin(name);
        else await deleteDoc(name);
        break;
      }
      case "search":
        await flushSaves();
        await invoke("selftest_write", {
          name: step.file,
          text: JSON.stringify(await backend.searchDocs(step.query), null, 2),
        });
        break;
      case "docs":
        await flushSaves();
        await invoke("selftest_write", {
          name: step.file,
          text: JSON.stringify(
            { open: currentDoc.value, sidebar: docs.value, onDisk: await backend.listDocs() },
            null,
            2,
          ),
        });
        break;
      case "export":
        await actions.exportSheet(step.format);
        break;
      case "copy": {
        const before = await invoke<string | null>("selftest_clipboard", {});
        if (step.what === "result") actions.copyResult();
        else if (step.what === "line") await actions.copyLineWithResult();
        else await actions.copySheet();
        await sleep(250);
        const copied = await invoke<string | null>("selftest_clipboard", {});
        if (before !== null) await invoke("selftest_clipboard", { restore: before });
        await invoke("selftest_write", { name: step.file, text: copied ?? "" });
        break;
      }
      case "keys": {
        update({ keypadOpen: true, keypadLayout: step.layout });
        await frames(3);
        for (const label of step.keys) {
          const key = [...document.querySelectorAll<HTMLButtonElement>(".keys .key")].find(
            (button) => button.textContent === label,
          );
          if (!key) throw new Error(`No “${label}” key on the ${step.layout} keypad`);
          key.click();
        }
        break;
      }
      case "update": {
        const outcome: Record<string, unknown> = { running: __APP_VERSION__ };
        const note = () =>
          invoke("selftest_write", { name: step.file, text: JSON.stringify(outcome, null, 2) });
        try {
          const found = await backend.checkForUpdate();
          outcome.found = found?.version ?? null;
          // Written down first: on Windows the installer takes over and this process ends.
          await note();
          if (found) {
            await backend.installUpdate();
            outcome.installed = true;
          }
        } catch (err) {
          outcome.error = err instanceof Error ? err.message : String(err);
        }
        await note();
        break;
      }
      case "key": {
        const target = editor.view()?.contentDOM;
        const code = { Tab: 9, Enter: 13, Escape: 27 }[step.key] ?? 0;
        target?.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: step.key,
            code: step.key,
            keyCode: code,
            which: code,
            bubbles: true,
            cancelable: true,
          }),
        );
        break;
      }
      case "waitAssist": {
        // Requests go out once typing has paused; give that pause time to pass first.
        await sleep(1000);
        const busy = () => assistReport().some((entry) => entry.state === "waiting");
        await waitFor(() => !busy(), step.ms ?? 30_000);
        await sleep(300);
        await waitFor(() => !busy(), step.ms ?? 30_000);
        break;
      }
      case "latency": {
        const runs = [];
        for (const [i, line] of step.lines.entries()) {
          const started = performance.now();
          const result = await backend.translate({
            id: 1_000_000 + i,
            line,
            variables: [],
            functions: [],
            model: step.model,
            provider: step.provider ?? "anthropic",
            endpoint: step.endpoint,
            fresh: true,
          });
          runs.push({
            line,
            ms: result.ok ? result.ms : null,
            wall: Math.round(performance.now() - started),
            ok: result.ok,
            expression: result.ok ? result.expression : undefined,
            reason: result.ok ? undefined : result.reason,
            message: result.ok ? undefined : result.message,
          });
        }
        await invoke("selftest_write", {
          name: step.file,
          text: JSON.stringify({ model: step.model, runs }, null, 2),
        });
        break;
      }
      case "localAi": {
        const started = performance.now();
        const events: { at: number; done?: number; total?: number; changed?: boolean }[] = [];
        const stop = backend.onLocalAi((p) =>
          events.push({ at: Math.round(performance.now() - started), ...(p ?? { changed: true }) }),
        );
        const before = await backend.localAiStatus();
        await backend.localAiDownload();
        let status = await backend.localAiStatus();
        const deadline = started + (step.ms ?? 600_000);
        while (status.downloading && performance.now() < deadline) {
          await sleep(500);
          status = await backend.localAiStatus();
        }
        stop();
        await refreshKey();
        await invoke("selftest_write", {
          name: step.file,
          text: JSON.stringify(
            { before, after: status, ms: Math.round(performance.now() - started), events },
            null,
            2,
          ),
        });
        break;
      }
      case "hover": {
        const view = editor.view();
        if (!view) break;
        const line = view.state.doc.line(step.line);
        const y = (view.coordsAtPos(line.from)?.top ?? -100) + 3;
        const target = [...document.querySelectorAll<HTMLElement>(".res")].find((el) => {
          const box = el.getBoundingClientRect();
          return box.top <= y && box.bottom >= y;
        });
        target?.dispatchEvent(new MouseEvent("mouseenter"));
        await sleep(350);
        if (step.file) {
          const tip = document.querySelector<HTMLElement>(".tooltip");
          await invoke("selftest_write", {
            name: step.file,
            text: JSON.stringify(
              {
                line: step.line,
                src: line.text,
                result: target?.textContent,
                card: tip?.innerText,
              },
              null,
              2,
            ),
          });
        }
        break;
      }
      case "quick":
        notes.quick = await invoke("selftest_quick", {
          text: step.text,
          file: step.file,
          screen: step.screen ?? null,
        });
        break;
      case "screen":
        notes[`screen:${step.file}`] = await invoke("selftest_screen", { name: step.file });
        break;
      case "pressHotkey": {
        const sent = await invoke<boolean>("selftest_press", { keys: step.keys });
        await sleep(1500);
        const appeared = (await invoke<{ quickVisible?: boolean }>("selftest_shell")).quickVisible;
        notes.pressHotkey = { sent, quickEntryAppeared: appeared ?? false };
        if (appeared) backend.hideQuickEntry();
        break;
      }
      case "hotkey":
        notes.hotkey = {
          combo: step.combo,
          registered: await backend.setQuickEntryHotkey(step.combo),
        };
        break;
      case "close": {
        backend.closeWindow();
        await sleep(600);
        const closed = await shellState();
        // Long enough for anything that might bring the window back by itself to have done so.
        await sleep(4200);
        const later = await shellState();
        backend.showMainWindow();
        await sleep(600);
        const reopened = await shellState();
        notes.close = {
          keepInTray: settings.value.keepInTray,
          visibleAfterClose: closed.mainVisible,
          visibleFiveSecondsLater: later.mainVisible,
          visibleAfterReopen: reopened.mainVisible,
        };
        break;
      }
      case "autostart": {
        // This registers the app with the system, so it is only done on throwaway CI machines.
        if (!(await shellState()).ci) {
          notes.autostart = { skipped: "not on a CI runner" };
          break;
        }
        const before = (await shellState()).launchAtLogin;
        await backend.setLaunchAtLogin(true);
        const on = (await shellState()).launchAtLogin;
        await backend.setLaunchAtLogin(false);
        const off = (await shellState()).launchAtLogin;
        notes.autostart = { before, afterEnable: on, afterDisable: off };
        break;
      }
      case "shell":
        await invoke("selftest_write", {
          name: step.file,
          text: JSON.stringify({ ...(await shellState()), ...notes }, null, 2),
        });
        break;
      case "sleep":
        await sleep(step.ms);
        break;
      case "exit":
        await invoke("selftest_exit", { code: step.code ?? 0 });
        return;
    }
    await frames();
  }
}

/** Run the self-test plan if the app was started in self-test mode. Says whether it was. */
export async function runSelfTest(): Promise<boolean> {
  const plan = await invoke<{ steps: Step[] } | null>("selftest_plan").catch(() => null);
  if (!plan?.steps) return false;
  void runPlan(plan.steps);
  return true;
}

async function runPlan(steps: Step[]) {
  // Anything that goes wrong in the page while under test is written down.
  const errors: string[] = [];
  const note = (text: string) => {
    errors.push(text);
    void invoke("selftest_write", { name: "page-errors.txt", text: errors.join("\n\n") });
  };
  window.addEventListener("error", (e) => note(`${e.message}\n${e.error?.stack ?? ""}`));
  window.addEventListener("unhandledrejection", (e) =>
    note(`Unhandled: ${e.reason?.stack ?? e.reason}`),
  );
  try {
    await run(steps);
  } catch (err) {
    await invoke("selftest_write", {
      name: "error.txt",
      text: String(err instanceof Error ? err.stack : err),
    });
    await invoke("selftest_exit", { code: 1 });
  }
}
