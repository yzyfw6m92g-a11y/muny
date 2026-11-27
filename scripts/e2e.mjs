#!/usr/bin/env node
// End-to-end check of a real build: run every self-test plan against the app and verify what
// came back. CI runs this on macOS and Windows runners; it works the same on a developer's Mac.
//
//   node scripts/e2e.mjs --app <path to .app | binary> [--out <dir>] [--only sheet,shell,…]
//
// Nothing here touches the user's own sheets, settings or keychain: the app keeps everything
// inside the output folder in self-test mode. Live prices are checked leniently, because a
// price source may be unreachable from wherever this runs; everything else is exact.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const app = arg("app");
if (!app) {
  console.error("usage: node scripts/e2e.mjs --app <path> [--out dir] [--only a,b]");
  process.exit(2);
}
const out = resolve(arg("out", "e2e"));
const only = arg("only")?.split(",");
const plans = join(root, "apps/desktop/tests/selftest");
const onCI = Boolean(process.env.CI);
const windows = process.platform === "win32";

const failures = [];
const notes = [];
let current = "";
const check = (ok, what) => {
  if (!ok) failures.push(`${current}: ${what}`);
};
const equal = (actual, expected, what) =>
  check(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
  );
const json = (dir, name) => JSON.parse(readFileSync(join(out, dir, "out", name), "utf8"));
const text = (dir, name) => readFileSync(join(out, dir, "out", name), "utf8");

/** Run one plan; returns false if the app did not finish it. */
function run(name, extra = []) {
  current = name;
  if (only && !only.includes(name)) return false;
  const dir = join(out, name);
  mkdirSync(dir, { recursive: true });
  const result = spawnSync(
    process.execPath,
    [join(root, "scripts/selftest.mjs"), "--app", app, "--out", dir, "--timeout", "150", ...extra],
    { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" },
  );
  if (result.status !== 0) {
    const where = existsSync(join(dir, "out/progress.txt"))
      ? ` (last steps: ${text(name, "progress.txt").split("\n").slice(-3).join(" | ")})`
      : "";
    failures.push(`${name}: the app exited with ${result.status}${where}`);
    return false;
  }
  for (const file of ["error.txt", "page-errors.txt"])
    if (existsSync(join(dir, "out", file))) failures.push(`${name}: ${file}: ${text(name, file)}`);
  return true;
}

// ── 1. The acceptance sheet from the brief ─────────────────────────────────────────────────
if (run("sheet")) {
  const { lines } = json("sheet", "results.json");
  const at = (n) => lines[n - 1];
  const exact = {
    2: "$840.00",
    3: "€540.00",
    4: "€300.00",
    9: "30",
    10: "$68.00",
    11: "12.5%",
    12: "3.11 mi",
    13: "22.22 °C",
    14: "2 h 15 min",
    17: "265",
    18: "0xFF",
    19: "4.5",
    21: "12",
    22: "48",
    24: "39",
    25: "x = 4",
    26: "x = 2, x = 3",
  };
  for (const [n, expected] of Object.entries(exact))
    equal(at(n).text, expected, `line ${n} “${at(n).src}”`);
  check(at(15).kind === "value" && /\d{4}$/.test(at(15).text), "line 15 is a date");
  check(at(16).kind === "value" && at(16).text.includes("Tokyo"), "line 16 is a time in Tokyo");
  // Live prices: a value with a named source, or a plain statement that it could not be had.
  // Shares and the index (lines 30 to 32) work with no setup too, through the built-in feed;
  // that feed is unofficial and does not always answer, least of all from a CI runner.
  for (const n of [5, 7, 28, 29, 30, 31, 32]) {
    const line = at(n);
    if (line.kind === "value")
      check(line.live?.length > 0 && line.live[0].source, `line ${n} names its source`);
    else notes.push(`sheet line ${n} “${line.src}”: ${line.kind} ${line.message ?? ""}`);
    check(["value", "error", "pending"].includes(line.kind), `line ${n} is live`);
    check(!/switched off/.test(line.message ?? ""), `line ${n} has a source without any setup`);
  }
  // Plain English with no API key: nothing shown, nothing sent.
  for (const n of [34, 35, 36]) equal(at(n).kind, "empty", `line ${n} without a key`);
  const chrome = json("sheet", "chrome.json");
  equal(chrome.titlebar?.height, 44, "title bar height");
  if (chrome.chrome?.trafficLights?.length) {
    const light = chrome.chrome.trafficLights[0];
    const centre = light.top + light.height / 2;
    check(
      Math.abs(centre - 22) <= 1,
      `traffic lights centred in the title bar (centre at ${centre})`,
    );
  }
}

// ── 1b. Shares and indices: on with no setup, off at once when switched off ───────────────
if (run("stocks", ["--plan", join(plans, "stocks.json")])) {
  const on = json("stocks", "on.json").lines;
  const off = json("stocks", "off.json").lines;
  const again = json("stocks", "on-again.json").lines;
  let answered = 0;
  for (const n of [1, 2, 3]) {
    const line = on[n - 1];
    if (line.kind === "value") {
      answered++;
      check(
        line.live?.some((q) => /Yahoo/.test(q.source)),
        `“${line.src}” names Yahoo Finance as its source`,
      );
    } else notes.push(`stocks “${line.src}”: ${line.kind} ${line.message ?? ""}`);
    check(!/switched off/.test(line.message ?? ""), `“${line.src}” has a source without any setup`);
    // Switched off: no price at all, at once, and the line says why.
    equal(off[n - 1].kind, "error", `“${line.src}” with the feed switched off`);
    check(
      /switched off/.test(off[n - 1].message ?? ""),
      `“${line.src}” says prices are switched off`,
    );
    check(
      !/switched off/.test(again[n - 1].message ?? ""),
      `“${line.src}” comes back when switched on`,
    );
  }
  if (answered === 0) notes.push("stocks: the built-in feed did not answer from this machine");
  // Currencies never depended on that switch.
  for (const lines of [on, off, again])
    check(
      lines[3].kind !== "error" || !/switched off/.test(lines[3].message ?? ""),
      "currencies are unaffected",
    );
}

// ── 2. Tray, menus, quick entry, closing to the tray ───────────────────────────────────────
if (run("shell", ["--plan", join(plans, "shell.json")])) {
  const shell = json("shell", "shell.json");
  equal(shell.tray, true, "tray icon exists");
  if (!windows) equal(shell.menus, ["Muny", "File", "Edit", "View", "Window", "Help"], "menu bar");
  equal(shell.hotkey?.registered, true, "global shortcut registers");
  equal(shell.quick?.shown, true, "quick entry appears");
  equal(shell.quick?.state?.result, "150 min", "quick entry answer");
  equal(shell.quick?.copied, "150 min", "Enter copies the answer");
  equal(shell.quick?.hiddenAfterEnter, true, "quick entry goes away after Enter");
  equal(shell.close?.visibleAfterClose, false, "closing the window hides it");
  equal(shell.close?.visibleFiveSecondsLater, false, "and it stays hidden");
  equal(shell.close?.visibleAfterReopen, true, "the window comes back");
}

// ── 3. Sheets, search, copying, export, keypad ─────────────────────────────────────────────
if (run("sheets", ["--plan", join(plans, "sheets.json")])) {
  equal(text("sheets", "copied-result.txt"), "$1,595.00", "copied result");
  equal(text("sheets", "copied-line.txt"), "sum = $1,595.00", "copied line with result");
  check(text("sheets", "copied-sheet.txt").includes("rent = $1450     $1,450.00"), "copied sheet");
  const exports = join(out, "sheets/out/exports");
  equal(
    readdirSync(exports).sort(),
    ["Budget.csv", "Budget.md", "Budget.pdf", "Budget.txt"],
    "exports",
  );
  check(
    readFileSync(join(exports, "Budget.pdf")).subarray(0, 5).toString() === "%PDF-",
    "PDF header",
  );
  check(readFileSync(join(exports, "Budget.csv"), "utf8").includes('5,sum,"$1,595.00"'), "CSV row");
  check(
    readFileSync(join(exports, "Budget.md"), "utf8").includes("| `sum` | **$1,595.00** |"),
    "Markdown row",
  );
  equal(
    json("sheets", "search.json")
      .map((hit) => hit.name)
      .sort(),
    ["Groceries", "Old list"],
    "search hits",
  );
  const docs = json("sheets", "docs.json");
  equal(
    docs.onDisk.map((d) => d.name).sort(),
    ["Budget", "Groceries", "Welcome"],
    "sheets on disk",
  );
  equal(docs.sidebar.find((d) => d.name === "Groceries")?.pinned, true, "pinned sheet");
  // Autosave: the files really are plain text in the sheets folder.
  const saved = readFileSync(join(out, "sheets/sheets/Groceries.txt"), "utf8");
  check(saved.includes("milk: 2 * $1.89"), "the sheet file holds what was typed");
  const keypad = json("sheets", "keypad.json").lines.filter((l) => l.src.trim());
  equal(
    keypad.map((l) => [l.src, l.text]),
    [
      ["7 * 6", "42"],
      ["sqrt(81) + 2^3", "17"],
      ["(12.5 - 2) / 3%", "350"],
      ["sin(30°) + ln(e)", "1.5"],
      ["5! / 2^2", "30"],
      ["abs(3 - 10) mod 4", "3"],
      ["0xFF AND 0b1010", "10"],
      ["255 in hex", "0xFF"],
      ["1 << 4 OR 3", "19"],
      ["0b1111 XOR 0b101 in bin", "0b1010"],
    ],
    "keypad lines and results",
  );
}

// ── 4. AI assist against the local stand-in for the API ────────────────────────────────────
if (run("llm", ["--plan", join(plans, "llm.json"), "--llm-mock"])) {
  const { lines } = json("llm", "results.json");
  const shown = (n) => [lines[n - 1].text ?? null, lines[n - 1].reading ?? null];
  equal(shown(3), ["$25.37", "($64.50 + 18%) / 3"], "tip line");
  equal(shown(4), ["$2,528.27", "pmt(400k, 6.5%, 30 years)"], "loan line");
  equal(shown(5), ["$1,120.00", "$28/hour * 40 hours"], "hours line");
  equal(shown(6), ["$725.00", "rent / 2"], "line that uses a name from the sheet");
  equal(lines[1].reading, "12 NVDA in GBP", "share line is read");
  for (const n of [7, 8])
    equal(shown(n), [null, null], `line ${n}: an invented number is thrown away`);
  equal(shown(9), [null, null], "a note is left alone");
  equal(shown(10), ["42", "7 * 6"], "a busy service is tried again");
  equal(shown(11), [null, null], "a refusal shows nothing");
  equal(
    json("llm", "after-accept.json").lines[2].src,
    "($64.50 + 18%) / 3",
    "Tab takes the reading",
  );

  const requests = json("llm", "llm-requests.json");
  equal(requests.length, 11, "one request per plain-English line, plus one retry");
  for (const request of requests) {
    const body = request.body ?? {};
    check(
      body.messages?.length === 1 && body.messages[0].content.startsWith("Line: "),
      "one line per request",
    );
    check(!JSON.stringify(body.messages).includes("1450"), "no values from the sheet are sent");
    check(body.system?.[0]?.cache_control?.type === "ephemeral", "the prompt is cacheable");
    check(body.output_config?.effort === "low", "low effort");
    check(request.headers["anthropic-version"] === "2026-10-21", "API version header");
  }
  check(
    new Set(requests.map((r) => JSON.stringify(r.body?.system))).size === 1,
    "the prompt never changes",
  );
}

// ── 5. The system around the app: login item, the real global shortcut, the screen ─────────
if (run("system", ["--plan", join(plans, "system.json")])) {
  const system = json("system", "system.json");
  if (onCI) {
    equal(system.autostart?.afterEnable, true, "launch at login switches on");
    equal(system.autostart?.afterDisable, false, "launch at login switches off");
  } else notes.push("system: launch at login is only exercised on CI runners");
  equal(system.hotkey?.registered, true, "global shortcut registers");
  if (windows)
    equal(system.pressHotkey?.quickEntryAppeared, true, "a real key press opens quick entry");
  equal(system.quick?.shown, true, "quick entry appears");
  for (const [key, value] of Object.entries(system))
    if (key.startsWith("screen:") && !value)
      notes.push(`system: no screen capture for ${key.slice(7)}`);
  if (system.quick && !system.quick.screen) notes.push("system: no screen capture of quick entry");
}

for (const note of notes) console.log(`note: ${note}`);
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:`);
  for (const failure of failures) console.error(`  ✗ ${failure}`);
  process.exit(1);
}
console.log(`\nAll end-to-end checks passed. Output: ${out}`);
