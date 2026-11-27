import {
  evaluateSheet,
  usesOnlyNumbersFrom,
  DEFAULT_SETTINGS,
  type QuoteState,
} from "@numy/engine";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The instructions given to the AI model describe the calculator's syntax. If they promised
// something the engine cannot do, the model would produce expressions that fail. So every
// example in the prompt is run through the real engine here.

const prompt = readFileSync(
  fileURLToPath(new URL("../src-tauri/src/llm-system-prompt.txt", import.meta.url)),
  "utf8",
);

const NOW = Date.UTC(2026, 10, 27, 15, 0, 0);
const quote = (price: number, extra = {}): QuoteState => ({
  price,
  ts: NOW - 60_000,
  source: "fixture",
  ...extra,
});
const quotes: Record<string, QuoteState> = {
  "FX:EUR": quote(1.1),
  "FX:GBP": quote(1.25),
  "CRYPTO:BTC": quote(95000),
  "STOCK:NVDA": quote(140, { currency: "USD" }),
  "STOCK:AAPL": quote(230, { currency: "USD" }),
  "STOCK:MSFT": quote(420, { currency: "USD" }),
  "INDEX:SPX": quote(6000),
  "INDEX:IXIC": quote(19000),
  "INDEX:DJI": quote(44000),
  "INDEX:FTSE": quote(8300),
  "INDEX:GDAXI": quote(19500),
  "INDEX:N225": quote(39000),
};
const env = {
  settings: DEFAULT_SETTINGS,
  now: NOW,
  timeZone: "America/New_York",
  // Any index or share the prompt mentions has a price here.
  prices: {
    get: (key: string) => quotes[key] ?? (key.startsWith("INDEX:") ? quote(1000) : undefined),
    version: () => 1,
  },
};
const calc = (sheet: string) => evaluateSheet(sheet, env).lines;

/** The examples: a line, optional names, and the answer the model should give. */
function examples() {
  const section = prompt.slice(prompt.indexOf("# Examples"));
  const out: { line: string; variables: string[]; answer: Record<string, unknown> }[] = [];
  const blocks = section.split(/\n(?=Line: )/).slice(1);
  for (const block of blocks) {
    const line = /^Line: (.*)$/m.exec(block)![1];
    const variables = (/^Variables: (.*)$/m.exec(block)?.[1] ?? "").split(", ").filter(Boolean);
    const json = /^\{.*\}$/m.exec(block);
    expect(json, `example “${line}” has an answer`).not.toBeNull();
    out.push({ line, variables, answer: JSON.parse(json![0]) });
  }
  return out;
}

describe("the instructions given to the model", () => {
  it("has examples the engine really calculates, built only from the line's numbers", () => {
    const all = examples();
    expect(all.length).toBeGreaterThanOrEqual(6);
    for (const { line, variables, answer } of all) {
      if (!answer.translatable) {
        expect(answer.expression, line).toBe("");
        continue;
      }
      const expression = String(answer.expression);
      expect(
        usesOnlyNumbersFrom(line, expression, DEFAULT_SETTINGS),
        `${line} → ${expression}`,
      ).toBe(true);
      const setup = variables.map((name) => `${name} = $1000`);
      const result = calc([...setup, expression].join("\n")).at(-1)!;
      expect(result.kind, `${expression}: ${result.message ?? ""}`).toBe("value");
    }
  });

  it("shows the line itself is not something the engine already reads", () => {
    // Otherwise the example teaches the model about lines it will never be sent.
    for (const { line, answer } of examples()) {
      if (!answer.translatable) continue;
      const result = calc(line)[0];
      expect(result.kind === "value", `“${line}” already calculates`).toBe(false);
    }
  });

  it("describes syntax the engine supports", () => {
    const syntax = prompt.slice(prompt.indexOf("# Numy syntax"), prompt.indexOf("# Examples"));
    const samples = [
      "5!",
      "2(3 + 4)",
      "3 billion",
      "20% of 150",
      "150 + 20%",
      "$80 - 15%",
      "25 is what % of 200",
      "120 is 20% of what",
      "% change from 80 to 100",
      "5 choose 2",
      "5 km in miles",
      "72 °F in °C",
      "60 mph in km/h",
      "2 GB in MB",
      "90 minutes in hours",
      "1.5 hours + 45 min",
      "$28/hour * 40 hours",
      "135 EUR",
      "100 USD in EUR",
      "1 BTC in USD",
      "12 NVDA in GBP",
      "10 AAPL + 5 MSFT in EUR",
      "S&P 500",
      "Nasdaq",
      "Dow",
      "FTSE 100",
      "DAX",
      "Nikkei",
      "today + 3 weeks",
      "days until 25 Dec",
      "days between 1 Mar and 15 Apr",
      "3pm in Tokyo",
      "now in London",
      "pmt(400k, 6.5%, 30 years)",
      "solve 2x + 3 = 11",
    ];
    for (const sample of samples) {
      expect(syntax, `the prompt mentions ${sample}`).toContain(sample);
      const result = calc(sample)[0];
      expect(result.kind, `${sample}: ${result.message ?? ""}`).toBe("value");
    }
    // Every function it names exists.
    const named = /Functions: ([^.]*)\./.exec(syntax)![1].split(", ");
    for (const fn of named) {
      const args = fn === "gcd" || fn === "lcm" || fn === "min" || fn === "max" ? "12, 18" : "0.5";
      expect(calc(`${fn}(${args})`)[0].kind, fn).toBe("value");
    }
    for (const call of [
      "round(3.14159, 2)",
      "compound(1000, 5%, 10 years)",
      "fv(1000, 5%, 10 years)",
      "pv(5000, 4%, 8 years)",
      "pi + e + phi",
    ])
      expect(calc(call)[0].kind, call).toBe("value");
  });

  it("is plain text that is the same on every machine", () => {
    expect(prompt).not.toContain("\r");
    expect(prompt.endsWith("\n")).toBe(true);
    // No dates, versions or anything else that would change between requests.
    expect(prompt).not.toMatch(/\b20\d\d\b/);
  });
});
