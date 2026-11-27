import { describe, expect, it } from "vitest";
import { Sheet } from "../src/index";
import { makeEnv } from "./fixtures";

// Where a keystroke's time goes in a large sheet. Run with PROFILE=1 to print the numbers:
//   PROFILE=1 npx vitest run test/profile.test.ts

function bigSheet(): string[] {
  const lines: string[] = [];
  for (let block = 0; block < 25; block++) {
    lines.push(
      `# Block ${block}`,
      `rate${block} = ${block + 1}.5%`,
      `base${block} = $${1000 + block * 37}`,
    );
    for (let i = 0; i < 12; i++) lines.push(`item ${i}: base${block} * ${i + 1} + rate${block}`);
    lines.push(
      `${block + 3} km in miles`,
      `sqrt(${block + 2}) * sin(${block}°) + ${block}^2 / 7`,
      `${block + 1} hours + ${block * 7 + 5} min`,
      "sum",
      "prev / 12",
      "",
    );
  }
  return lines;
}

describe("keystroke cost", () => {
  it("is dominated by the lines that changed, not by the size of the sheet", () => {
    const lines = bigSheet();
    const env = makeEnv();
    const sheet = new Sheet();
    sheet.evaluateLines(lines, env);
    const untouched: number[] = [];
    const edited: number[] = [];
    for (let k = 0; k < 200; k++) {
      let start = performance.now();
      sheet.evaluateLines(lines, env);
      untouched.push(performance.now() - start);
      const next = [...lines];
      next[420] = `item 5: base20 * 6 + rate20 + ${k}`;
      start = performance.now();
      sheet.evaluateLines(next, env);
      edited.push(performance.now() - start);
      sheet.evaluateLines(lines, env);
    }
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
    if (process.env.PROFILE) {
      console.log(
        `no change: ${median(untouched).toFixed(3)} ms · one edited line: ${median(edited).toFixed(3)} ms`,
      );
    }
    // Walking 500 cached lines must cost far less than a frame.
    expect(median(untouched)).toBeLessThan(4);
  });
});
