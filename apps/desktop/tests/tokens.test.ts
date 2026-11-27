import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Every text colour must reach WCAG AA (4.5:1) on every surface it is used on, in both themes.

const css = readFileSync(
  fileURLToPath(new URL("../src/styles/tokens.css", import.meta.url)),
  "utf8",
);

function theme(selector: string): Record<string, string> {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`tokens.css: no block for ${selector}`);
  const block = css.slice(at, css.indexOf("\n}", at));
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) out[m[1]] = m[2];
  return out;
}

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT = ["text", "text-2", "text-3", "accent", "danger", "warn", "ok"];
const SYNTAX = [
  "syn-number",
  "syn-operator",
  "syn-unit",
  "syn-currency",
  "syn-variable",
  "syn-function",
  "syn-keyword",
  "syn-ticker",
  "syn-date",
  "syn-comment",
  "syn-header",
  "syn-label",
];
// Surface → the text colours that appear on it.
const USES: Record<string, string[]> = {
  bg: [...TEXT, ...SYNTAX],
  "bg-raised": TEXT,
  "bg-sunken": ["text", "text-2", "text-3", "accent"],
  "bg-hover": ["text", "text-2", "accent"],
  "bg-active": ["text", "accent"],
};

for (const [name, selector] of [
  ["dark", '[data-theme="dark"]'],
  ["light", '[data-theme="light"]'],
] as const) {
  describe(`${name} theme contrast`, () => {
    const tokens = theme(selector);
    for (const [surface, colours] of Object.entries(USES)) {
      for (const colour of colours) {
        it(`--${colour} on --${surface} meets AA`, () => {
          expect(tokens[surface], `--${surface}`).toBeDefined();
          expect(tokens[colour], `--${colour}`).toBeDefined();
          const ratio = contrast(tokens[colour], tokens[surface]);
          expect(
            ratio,
            `${tokens[colour]} on ${tokens[surface]} is ${ratio.toFixed(2)}:1`,
          ).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
    it("white on the accent fill meets AA (primary buttons, the logo)", () => {
      expect(contrast("#ffffff", tokens["accent-fill"])).toBeGreaterThanOrEqual(4.5);
    });
  });
}
