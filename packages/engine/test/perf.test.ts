import { describe, expect, it } from "vitest";
import { Sheet } from "../src/index";
import { makeEnv } from "./fixtures";

// The brief: "A 500-line sheet stays under one frame per keystroke."

function bigSheet(): string[] {
  const lines: string[] = [];
  for (let block = 0; block < 25; block++) {
    lines.push(`# Block ${block}`);
    lines.push(`rate${block} = ${block + 1}.5%`);
    lines.push(`base${block} = $${1000 + block * 37}`);
    for (let i = 0; i < 12; i++) {
      lines.push(`item ${i}: base${block} * ${i + 1} + rate${block}`);
    }
    lines.push(`${block + 3} km in miles`);
    lines.push(`sqrt(${block + 2}) * sin(${block}°) + ${block}^2 / 7`);
    lines.push(`${block + 1} hours + ${block * 7 + 5} min`);
    lines.push("sum");
    lines.push("prev / 12");
    lines.push("");
  }
  return lines;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];

describe("performance", () => {
  const lines = bigSheet();
  const env = makeEnv();

  it("has a 500-line fixture", () => {
    expect(lines.length).toBeGreaterThanOrEqual(500);
  });

  it("re-evaluates a keystroke in a 500-line sheet in well under one frame", () => {
    const sheet = new Sheet();
    sheet.evaluateLines(lines, env);
    const target = lines.findIndex((l) => l.startsWith("item 5")) + 20 * 20;
    const times: number[] = [];
    for (let k = 0; k < 40; k++) {
      // Simulate typing: the line's text changes on every keystroke.
      const edited = [...lines];
      edited[target] = `item 5: base20 * 6 + rate20 + ${k}`;
      const start = performance.now();
      const result = sheet.evaluateLines(edited, env);
      times.push(performance.now() - start);
      // The edited line, the block total and the line that reads it.
      expect(result.recomputed).toBeLessThanOrEqual(3);
    }
    // One frame at 60 Hz is 16.7 ms. This takes about 0.15 ms on a laptop; the limit leaves
    // room for slow, noisy CI machines while still failing long before a frame is at risk.
    expect(median(times)).toBeLessThan(3);
  });

  it("evaluates the whole 500-line sheet from cold in a few frames", () => {
    const times: number[] = [];
    for (let k = 0; k < 5; k++) {
      const start = performance.now();
      new Sheet().evaluateLines(lines, env);
      times.push(performance.now() - start);
    }
    expect(median(times)).toBeLessThan(150);
  });
});
