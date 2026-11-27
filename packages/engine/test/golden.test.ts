import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { evaluateSheet, type EngineSettings, type EvalEnv, type LineResult } from "../src/index";
import { FIXED_NOW, makeEnv } from "./fixtures";

// The golden corpus: `expression → expected result`, one per line. See the header of golden.txt
// for the format. Expectations are never loosened to make a failing case pass.

interface Case {
  line: number;
  section: string;
  /** Lines of the sheet; a single-expression case has one. */
  lines: { src: string; expected?: string; line: number }[];
  settings: Partial<EngineSettings>;
  now?: number;
  timeZone?: string;
}

const ARROW = " → ";

function parseSetting(
  key: string,
  value: string,
  c: { settings: Partial<EngineSettings>; now?: number; timeZone?: string },
) {
  switch (key) {
    case "angle":
      c.settings.angleUnit = value as "rad" | "deg";
      break;
    case "decimals":
      c.settings.decimals = value === "auto" ? "auto" : Number(value);
      break;
    case "rounding":
      c.settings.rounding = value as "half-up" | "half-even";
      break;
    case "tsep":
      c.settings.thousandsSep = (
        value === "space" ? " " : value === "none" ? "" : value
      ) as EngineSettings["thousandsSep"];
      break;
    case "dsep":
      c.settings.decimalSep = value as "." | ",";
      break;
    case "currency":
      c.settings.defaultCurrency = value;
      break;
    case "time":
      c.settings.timeFormat = value as "12h" | "24h";
      break;
    case "cssbase":
      c.settings.cssBasePx = Number(value);
      break;
    case "ppi":
      c.settings.cssPpi = Number(value);
      break;
    case "tz":
      c.timeZone = value;
      break;
    case "now":
      c.now = Date.parse(value);
      break;
    default:
      throw new Error(`golden.txt: unknown setting ${key}`);
  }
}

function load(): Case[] {
  const path = fileURLToPath(new URL("./golden.txt", import.meta.url));
  const cases: Case[] = [];
  let section = "";
  let context: { settings: Partial<EngineSettings>; now?: number; timeZone?: string } = {
    settings: {},
  };
  let sheet: Case | undefined;
  const split = (raw: string, line: number) => {
    const at = raw.lastIndexOf(ARROW);
    if (at < 0)
      return raw.endsWith(" →")
        ? { src: raw.slice(0, -2), expected: "", line }
        : { src: raw, line };
    return { src: raw.slice(0, at), expected: raw.slice(at + ARROW.length).trim(), line };
  };
  readFileSync(path, "utf8")
    .split(/\r?\n/)
    .forEach((raw, index) => {
      const line = index + 1;
      if (sheet) {
        if (raw.trim() === "@end") {
          cases.push(sheet);
          sheet = undefined;
        } else sheet.lines.push(split(raw, line));
        return;
      }
      const text = raw.trim();
      if (!text) return;
      if (text.startsWith("## ")) section = text.slice(3);
      else if (text.startsWith("#")) return;
      else if (text === "@sheet") sheet = { line, section, lines: [], ...structuredClone(context) };
      else if (text === "@reset") context = { settings: {} };
      else if (text.startsWith("@set ")) {
        for (const pair of text.slice(5).split(/\s+/)) {
          const eq = pair.indexOf("=");
          parseSetting(pair.slice(0, eq), pair.slice(eq + 1), context);
        }
      } else {
        const one = split(raw, line);
        if (one.expected === undefined)
          throw new Error(`golden.txt:${line}: missing “ → expected”`);
        cases.push({ line, section, lines: [one], ...structuredClone(context) });
      }
    });
  if (sheet) throw new Error("golden.txt: @sheet without @end");
  return cases;
}

function shown(r: LineResult): string {
  if (r.kind === "value") return (r.approx && !r.text!.includes("≈") ? "≈ " : "") + r.text!;
  if (r.kind === "error") return `!${r.message}`;
  if (r.kind === "pending") return "(pending)";
  return r.note ? `(${r.note})` : "";
}

function check(actual: string, expected: string, where: string) {
  // `!text` expects an error whose message contains the text; a bare `!` accepts any error.
  if (expected.startsWith("!")) {
    expect(
      actual.startsWith("!"),
      `${where}\n  expected an error, got: ${actual || "(nothing)"}`,
    ).toBe(true);
    expect(actual.toLowerCase(), where).toContain(expected.slice(1).toLowerCase());
  } else expect(actual, where).toBe(expected);
}

const cases = load();
const total = cases.reduce((n, c) => n + c.lines.filter((l) => l.expected !== undefined).length, 0);

describe("golden corpus", () => {
  it("has at least 300 cases", () => {
    expect(total).toBeGreaterThanOrEqual(300);
  });

  const sections = [...new Set(cases.map((c) => c.section))];
  for (const section of sections) {
    describe(section, () => {
      for (const c of cases.filter((x) => x.section === section)) {
        const title = c.lines.length === 1 ? c.lines[0].src : `sheet at line ${c.line}`;
        it(`${title}  (golden.txt:${c.line})`, () => {
          const env: EvalEnv = makeEnv(c.settings, {
            now: c.now ?? FIXED_NOW,
            ...(c.timeZone ? { timeZone: c.timeZone } : {}),
          });
          const result = evaluateSheet(c.lines.map((l) => l.src).join("\n"), env);
          c.lines.forEach((l, i) => {
            if (l.expected === undefined) return;
            check(shown(result.lines[i]), l.expected, `golden.txt:${l.line}  ${l.src}`);
          });
        });
      }
    });
  }
});

export const GOLDEN_CASE_COUNT = total;
