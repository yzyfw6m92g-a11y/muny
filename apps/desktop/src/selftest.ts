import { invoke } from "@tauri-apps/api/core";
import type { EngineSettings } from "@numy/engine";
import { backend } from "./backend";
import { editor } from "./editor/Editor";
import { platform } from "./platform";
import { openDoc, refreshDocs } from "./state/docs";
import { priceStatus } from "./state/prices";
import { settings, update, updateEngine, type AppSettings } from "./state/settings";
import { panel, settingsTab, type Panel } from "./state/ui";

// The UI half of self-test mode (see src-tauri/src/selftest.rs): run the steps of a plan
// against the real app and write down what happened.

type Step =
  | { do: "sheet"; name: string; text: string }
  | { do: "open"; name: string }
  | { do: "waitPrices"; ms?: number }
  | { do: "results"; file: string }
  | { do: "snapshot"; file: string }
  | { do: "chrome"; file: string }
  | { do: "settings"; patch?: Partial<AppSettings>; engine?: Partial<EngineSettings> }
  | { do: "panel"; name: Panel; tab?: string }
  | { do: "click"; selector: string }
  | { do: "type"; text: string }
  | { do: "line"; n: number }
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

async function run(steps: Step[]) {
  const started = Date.now();
  const log: string[] = [];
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

/** Run the self-test plan if the app was started in self-test mode. */
export async function runSelfTest() {
  const plan = await invoke<{ steps: Step[] } | null>("selftest_plan").catch(() => null);
  if (!plan?.steps) return;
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
    await run(plan.steps);
  } catch (err) {
    await invoke("selftest_write", {
      name: "error.txt",
      text: String(err instanceof Error ? err.stack : err),
    });
    await invoke("selftest_exit", { code: 1 });
  }
}
