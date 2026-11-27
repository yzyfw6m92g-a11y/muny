#!/usr/bin/env node
// Measure how long AI assist takes with each model, through a real build of the app.
//
//   ANTHROPIC_API_KEY=sk-ant-… node scripts/llm-latency.mjs --app <path to .app | binary>
//                                                           [--runs 6] [--mock]
//
// Each model translates the same set of plain-English lines, one after another, with saved
// answers switched off. The time is the full round trip as the app experiences it: request
// out, model thinking, answer back. The first call per model also writes the prompt cache, so
// it is reported on its own.
//
// The key is passed to the app for this run only (never written anywhere). --mock uses the
// local stand-in instead of the real API, to check that the script itself works.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const app = arg("app");
const mock = args.includes("--mock");
if (!app || (!mock && !process.env.ANTHROPIC_API_KEY)) {
  console.error(
    "usage: ANTHROPIC_API_KEY=… node scripts/llm-latency.mjs --app <path> [--runs 6] [--mock]",
  );
  process.exit(2);
}

const MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];
const LINES = [
  "tip 18% on $64.50 split 3 ways",
  "how much are 12 shares of nvidia in pounds",
  "monthly payment on 400k at 6.5% over 30 years",
  "40 hours at $28 per hour",
  "what is 15 percent off a 240 euro jacket in dollars",
  "how many days from today until 14 March",
  "average of 12, 18 and 33",
  "call the bank about the 3 missing payments",
];
const runs = Math.max(2, Math.min(LINES.length, Number(arg("runs", "6"))));

const out = mkdtempSync(join(tmpdir(), "numy-latency-"));
const plan = {
  steps: [
    ...MODELS.map((model) => ({
      do: "latency",
      model,
      lines: LINES.slice(0, runs),
      file: `latency-${model}.json`,
    })),
    { do: "exit" },
  ],
};
const planFile = join(out, "latency-plan.json");
writeFileSync(planFile, JSON.stringify(plan, null, 2));

const run = spawnSync(
  process.execPath,
  [
    join(root, "scripts/selftest.mjs"),
    "--app",
    app,
    "--plan",
    planFile,
    "--out",
    out,
    "--timeout",
    String(60 + runs * MODELS.length * 25),
    ...(mock ? ["--llm-mock"] : []),
  ],
  { stdio: ["ignore", "ignore", "inherit"], env: process.env },
);
if (run.status !== 0) {
  console.error(`The app exited with ${run.status}; see ${join(out, "out")}`);
  process.exit(1);
}

const median = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};
const seconds = (ms) => (ms === undefined ? "—" : `${(ms / 1000).toFixed(2)} s`);

const rows = [];
for (const model of MODELS) {
  const data = JSON.parse(readFileSync(join(out, "out", `latency-${model}.json`), "utf8"));
  // A line the model declines to translate still took a full round trip.
  const timed = data.runs.filter((r) => r.ok || r.reason === "cannot_translate");
  const failed = data.runs.filter((r) => !r.ok && r.reason !== "cannot_translate");
  const times = timed.map((r) => r.ms ?? r.wall);
  const warm = times.slice(1);
  rows.push({
    model,
    first: times[0],
    median: warm.length ? median(warm) : undefined,
    slowest: warm.length ? Math.max(...warm) : undefined,
    translated: data.runs.filter((r) => r.ok).length,
    asked: data.runs.length,
    failed: failed.map((r) => `${r.reason}${r.message ? `: ${r.message}` : ""}`),
  });
}

console.log(
  `AI assist round trip, ${runs} lines per model${mock ? " (local stand-in, not the real API)" : ""}:\n`,
);
console.log("| Model | First call | Median after that | Slowest | Translated |");
console.log("| --- | --- | --- | --- | --- |");
for (const r of rows)
  console.log(
    `| \`${r.model}\` | ${seconds(r.first)} | ${seconds(r.median)} | ${seconds(r.slowest)} | ${r.translated} of ${r.asked} |`,
  );
for (const r of rows)
  for (const failure of new Set(r.failed)) console.log(`\n${r.model}: ${failure}`);
console.log(`\nRaw timings: ${join(out, "out")}`);
