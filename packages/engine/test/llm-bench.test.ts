// How well does a local model translate plain-English lines for Muny? Each answer is run through
// the engine and compared with the expression a person would write. Skipped unless asked for:
//
//   LLM_MODELS=qwen3-1.7b LLM_NO_THINK=1 npx vitest run test/llm-bench.test.ts
//
// with an OpenAI-compatible server (LM Studio, Ollama, llama.cpp) at LLM_URL, by default
// http://127.0.0.1:1234/v1. The results in the README's table came from this file.
import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import { evaluateSheet, usesOnlyNumbersFrom, DEFAULT_SETTINGS } from "../src/index";
import { makeEnv } from "./fixtures";

const PROMPT = readFileSync(
  new URL("../../../apps/desktop/src-tauri/src/llm-system-prompt.txt", import.meta.url),
  "utf8",
);
const URL_BASE = process.env.LLM_URL ?? "http://127.0.0.1:1234/v1";
const MODELS = (process.env.LLM_MODELS ?? "").split(",").filter(Boolean);
const NO_THINK = process.env.LLM_NO_THINK === "1";

interface Case {
  line: string;
  /** Sheet lines above the line, defining variables. */
  sheet?: string;
  /** What Muny should compute; null when the line should show nothing. */
  want: string | null;
  example?: boolean;
}

const CASES: Case[] = [
  { line: "how much are 12 shares of nvidia in pounds", want: "12 NVDA in GBP", example: true },
  { line: "tip 18% on $64.50 split 3 ways", want: "($64.50 + 18%) / 3", example: true },
  { line: "what are 5 apple shares worth in euros", want: "5 AAPL in EUR" },
  { line: "how much is 2 bitcoin in euros", want: "2 BTC in EUR" },
  { line: "convert 100 dollars to euros at today's rate", want: "100 USD in EUR" },
  { line: "20 percent off $149.99", want: "$149.99 - 20%" },
  { line: "add 15 percent to 80", want: "80 + 15%" },
  { line: "lunch was $42 for 3 people plus 20% tip, what does each pay", want: "($42 + 20%) / 3" },
  { line: "what's 15% of my rent", sheet: "rent = $1450", want: "15% of rent" },
  { line: "split $240 between 4 people", want: "$240 / 4" },
  { line: "if I save $250 a month for 2 years how much is that", want: "$250/month * 2 years" },
  { line: "35 hours at $22 an hour", want: "$22/hour * 35 hours" },
  { line: "total of 120, 45 and 30", want: "120 + 45 + 30" },
  { line: "monthly payment on a 25k car loan at 7% for 5 years", want: "pmt(25k, 7%, 5 years)" },
  { line: "what will 10k grow to at 5% over 10 years", want: "compound(10k, 5%, 10 years)" },
  { line: "how many miles is 42 km", want: "42 km in miles" },
  { line: "how many weeks are in 90 days", want: "90 days in weeks" },
  { line: "double the budget", sheet: "budget = $5,000", want: "budget * 2" },
  {
    line: "what is the kitchen cabinets cost plus 8% tax",
    sheet: "kitchen cabinets = $4,500",
    want: "kitchen cabinets + 8%",
  },
  { line: "raise 250 by 12 percent", want: "250 + 12%" },
  { line: "how much is 3 ether in dollars", want: "3 ETH in USD" },
  { line: "how many seconds are in 2 hours", want: "2 hours in seconds" },
  { line: "dinner for 5 came to $180 with a 15% tip, per person", want: "($180 + 15%) / 5" },
  { line: "$40 a week for 6 months", want: "$40/week * 6 months" },
  { line: "my flight leaves at 6 and I have 2 bags", want: null },
  { line: "call the bank about the 3 missing payments", want: null, example: true },
  { line: "how many days until christmas", want: null, example: true },
  { line: "remember to buy 2 cartons of milk", want: null },
  { line: "what is 3 apples at the usual price", want: null },
  { line: "the meeting is at 3 with 4 people", want: null },
];

const SCHEMA = {
  type: "object",
  properties: {
    translatable: { type: "boolean" },
    expression: { type: "string" },
    note: { type: "string" },
  },
  required: ["translatable", "expression", "note"],
  additionalProperties: false,
};

function userMessage(c: Case, variables: string[]) {
  let text = `Line: ${c.line}`;
  if (variables.length) text += `\nVariables: ${variables.join(", ")}`;
  return NO_THINK ? `${text} /no_think` : text;
}

/** What Muny shows for `expr` on a sheet that starts with `sheet`. */
function shown(sheet: string | undefined, expr: string): string {
  const text = sheet ? `${sheet}\n${expr}` : expr;
  const r = evaluateSheet(text, makeEnv());
  const line = r.lines[r.lines.length - 1]!;
  return line.kind === "value" ? line.text! : "";
}

async function ask(model: string, c: Case) {
  const variables = c.sheet
    ? evaluateSheet(c.sheet, makeEnv())
        .symbols.filter((s) => s.kind === "var")
        .map((s) => s.name)
    : [];
  const started = Date.now();
  const res = await fetch(`${URL_BASE}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 400,
      stream: false,
      messages: [
        { role: "system", content: PROMPT },
        { role: "user", content: userMessage(c, variables) },
      ],
      response_format: {
        type: "json_schema",
        json_schema: { name: "translation", strict: true, schema: SCHEMA },
      },
    }),
  });
  const ms = Date.now() - started;
  const body = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { completion_tokens?: number };
    error?: unknown;
  };
  const content = body.choices?.[0]?.message?.content ?? "";
  let answer: { translatable?: boolean; expression?: string } = {};
  try {
    answer = JSON.parse(content.replace(/<think>[\s\S]*?<\/think>/g, "").trim());
  } catch {
    /* unreadable answer counts as no translation */
  }
  const expr = answer.translatable ? (answer.expression ?? "").trim() : "";
  const honest = expr ? usesOnlyNumbersFrom(c.line, expr, DEFAULT_SETTINGS) : false;
  const got = expr && honest ? shown(c.sheet, expr) : "";
  const want = c.want === null ? "" : shown(c.sheet, c.want);
  return {
    ok: got === want,
    ms,
    tokens: body.usage?.completion_tokens ?? 0,
    expr,
    honest,
    got,
    want,
    raw: res.ok ? undefined : JSON.stringify(body.error ?? body).slice(0, 200),
  };
}

test("every expected answer is one the engine calculates", () => {
  for (const c of CASES) if (c.want) expect(shown(c.sheet, c.want), c.want).not.toBe("");
});

test.skipIf(!MODELS.length)("local model bench", { timeout: 1_800_000 }, async () => {
  const report: string[] = [];
  for (const model of MODELS) {
    // Warm up: the first request loads the model.
    const t0 = Date.now();
    await ask(model, CASES[0]!);
    report.push(`\n## ${model}  (first request incl. load: ${Date.now() - t0} ms)`);
    let pass = 0;
    let passNew = 0;
    let total = 0;
    let newTotal = 0;
    const times: number[] = [];
    for (const c of CASES) {
      const r = await ask(model, c);
      total++;
      if (!c.example) newTotal++;
      if (r.ok) {
        pass++;
        if (!c.example) passNew++;
      }
      times.push(r.ms);
      report.push(
        `${r.ok ? "PASS" : "FAIL"} ${String(r.ms).padStart(5)} ms  ${c.example ? "[ex] " : ""}${c.line}\n` +
          `       → ${r.expr || "(none)"}${r.expr && !r.honest ? "  [discarded: own number]" : ""}` +
          `  =  ${r.got || "(nothing)"}${r.ok ? "" : `   want ${r.want || "(nothing)"}`}` +
          (r.raw ? `\n       error: ${r.raw}` : ""),
      );
    }
    times.sort((a, b) => a - b);
    report.push(
      `score ${pass}/${total}  (not in the instructions' examples: ${passNew}/${newTotal})  ` +
        `median ${times[Math.floor(times.length / 2)]} ms, slowest ${times[times.length - 1]} ms`,
    );
  }
  const out = report.join("\n");
  console.log(out);
  writeFileSync(process.env.LLM_REPORT ?? "/dev/null", out);
});
