#!/usr/bin/env node
// Drive a real build of the app in self-test mode and collect what it reports.
//
//   node scripts/selftest.mjs --app <path to .app | binary> [--plan <plan.json>] [--out <dir>]
//                             [--sheet <file.txt>] [--settings <json>] [--offline]
//                             [--llm-mock | --llm-mock-no-beta] [--updates] [--timeout <seconds>]
//
// --llm-mock runs a local stand-in for the Anthropic API (scripts/llm-mock.mjs), so that AI
// assist can be exercised with no key; what the app sent it is written to llm-requests.json.
// With ANTHROPIC_API_KEY set in the environment and no --llm-mock, the real API is used.
//
// Without --plan, a default plan opens the brief's acceptance sheet (or --sheet), waits for
// live prices, records every line's result and snapshots the window. Output goes to
// <out>/out: results.json, chrome.json and PNG snapshots. The user's own sheets and settings
// are never touched: the app keeps everything inside <out> in this mode.

import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startLlmMock } from "./llm-mock.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const app = JSON.parse(readFileSync(join(root, "app.config.json"), "utf8"));

function binaryOf(path) {
  const full = resolve(path);
  if (!full.endsWith(".app")) return full;
  const dir = join(full, "Contents/MacOS");
  const names = readdirSync(dir);
  return join(dir, names.find((n) => n === app.slug) ?? names[0]);
}

const appPath = arg("app");
if (!appPath) {
  console.error(
    "usage: node scripts/selftest.mjs --app <path> [--plan plan.json] [--out dir] [--sheet file]",
  );
  process.exit(2);
}
const out = resolve(arg("out", mkdtempSync(join(tmpdir(), `${app.slug}-selftest-`))));
mkdirSync(out, { recursive: true });
rmSync(join(out, "out"), { recursive: true, force: true });

let plan;
if (arg("plan")) plan = JSON.parse(readFileSync(resolve(arg("plan")), "utf8"));
else {
  const sheetFile = arg("sheet", join(root, "apps/desktop/tests/fixtures/brief-sheet.txt"));
  plan = {
    steps: [
      // The stand-in, or a real key, is for Anthropic's API: choose it, since the built-in
      // model is the default.
      ...(args.includes("--llm-mock") ||
      args.includes("--llm-mock-no-beta") ||
      process.env.ANTHROPIC_API_KEY
        ? [{ do: "settings", patch: { llmProvider: "anthropic" } }]
        : []),
      // --settings '{"allowUnofficialStocks":true}' applies app settings before the sheet opens.
      ...(arg("settings") ? [{ do: "settings", patch: JSON.parse(arg("settings")) }] : []),
      { do: "sheet", name: "Self-test", text: readFileSync(sheetFile, "utf8") },
      // With the stand-in for the AI API, wait for the plain-English lines to be read too.
      ...(args.includes("--llm-mock") ? [{ do: "waitAssist", ms: 30000 }] : []),
      { do: "waitPrices", ms: 25000 },
      // --refresh: force a re-fetch first (with --offline this shows cached values as stale).
      ...(args.includes("--refresh") ? [{ do: "refresh" }, { do: "waitPrices", ms: 25000 }] : []),
      // --line <n>: scroll that line into view before the snapshot.
      ...(arg("line") ? [{ do: "line", n: Number(arg("line")) }] : []),
      { do: "results", file: "results.json" },
      { do: "chrome", file: "chrome.json" },
      { do: "snapshot", file: "sheet.png" },
      { do: "exit" },
    ],
  };
}
writeFileSync(join(out, "plan.json"), JSON.stringify(plan, null, 2));

const mock =
  args.includes("--llm-mock") || args.includes("--llm-mock-no-beta")
    ? await startLlmMock({ rejectBeta: args.includes("--llm-mock-no-beta") })
    : null;
// The app reads keys from its keychain; a self-test gets them from the environment instead.
const llmKey = mock ? "sk-ant-selftest-not-a-real-key" : process.env.ANTHROPIC_API_KEY;

const timeout = Number(arg("timeout", "90")) * 1000;
const { ANTHROPIC_API_KEY: _unused, ...inherited } = process.env;
const child = spawn(binaryOf(appPath), [], {
  env: {
    ...inherited,
    APP_SELFTEST_DIR: out,
    ...(llmKey ? { APP_SELFTEST_KEY_ANTHROPIC: llmKey } : {}),
    ...(mock ? { APP_SELFTEST_LLM_URL: mock.url } : {}),
    // --updates: let the app look for (and install) a newer release, which self-tests
    // otherwise never do.
    ...(args.includes("--updates") ? { APP_SELFTEST_UPDATES: "1" } : {}),
    // --offline: point every request at a dead local port, as if the network were down.
    ...(args.includes("--offline")
      ? {
          HTTPS_PROXY: "http://127.0.0.1:9",
          HTTP_PROXY: "http://127.0.0.1:9",
          ALL_PROXY: "http://127.0.0.1:9",
        }
      : {}),
  },
  stdio: ["ignore", "inherit", "inherit"],
});
const timer = setTimeout(() => {
  console.error(`selftest: no exit after ${timeout / 1000}s, stopping the app`);
  child.kill("SIGKILL");
}, timeout);

child.on("exit", async (code, signal) => {
  clearTimeout(timer);
  if (mock) {
    writeFileSync(join(out, "out/llm-requests.json"), JSON.stringify(mock.requests, null, 2));
    await mock.close();
  }
  const results = join(out, "out/results.json");
  const failed = join(out, "out/error.txt");
  if (existsSync(failed)) console.error(readFileSync(failed, "utf8"));
  if (existsSync(results)) {
    const data = JSON.parse(readFileSync(results, "utf8"));
    console.log(`${data.app.name} ${data.app.version} · ${data.platform} · ${data.timeZone}`);
    console.log(`prices: ${JSON.stringify(data.prices)}`);
    for (const line of data.lines) {
      const shown =
        line.kind === "value"
          ? `${line.approx && !line.text.includes("≈") ? "≈ " : ""}${line.text}${line.stale ? "  (stale)" : line.live ? "  •" : ""}`
          : line.kind === "error"
            ? `!${line.message}`
            : line.kind === "pending"
              ? "(pending)"
              : "";
      const ghost = line.ghost ? `   ⟨${line.ghost.trim()}⟩` : "";
      console.log(`${String(line.n).padStart(3)}  ${line.src.padEnd(48)} ${shown}${ghost}`);
    }
  }
  console.log(`\nselftest: exit ${code ?? signal}; output in ${join(out, "out")}`);
  if (!args.includes("--keep") && !arg("out")) console.log(`(temporary folder: ${out})`);
  process.exit(code ?? 1);
});
