import { describe, expect, it } from "vitest";
import { Sheet } from "../src/index";
import { makeEnv } from "./fixtures";

// Where the time goes when a large sheet is evaluated from nothing. Run with PROFILE=1 to print:
//   PROFILE=1 npx vitest run test/coldprofile.test.ts

const KINDS: Record<string, (i: number) => string> = {
  arithmetic: (i) => `${i + 3} * 17 + ${i} / 4 - 2^${(i % 7) + 2}`,
  money: (i) => `item ${i}: $${1000 + i * 37} * ${(i % 12) + 1} + ${(i % 9) + 1}.5%`,
  units: (i) => `${i + 3} km in miles`,
  time: (i) => `${(i % 20) + 1} hours + ${(i * 7) % 55} min`,
  trig: (i) => `sqrt(${i + 2}) * sin(${i}°) + ${i}^2 / 7`,
  variable: (i) => `rate${i} = ${i + 1}.5%`,
  date: (i) => `today + ${i} days`,
};

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];

describe("cold evaluation cost by kind of line", () => {
  it("stays in the tens of microseconds per ordinary line", () => {
    const env = makeEnv();
    const report: string[] = [];
    const perLine: Record<string, number> = {};
    for (const [kind, make] of Object.entries(KINDS)) {
      const lines = Array.from({ length: 200 }, (_, i) => make(i));
      const times: number[] = [];
      for (let run = 0; run < 7; run++) {
        const start = performance.now();
        new Sheet().evaluateLines(lines, env);
        times.push(performance.now() - start);
      }
      perLine[kind] = (median(times) / lines.length) * 1000;
      report.push(`${kind.padEnd(11)} ${perLine[kind].toFixed(1)} µs/line`);
    }
    if (process.env.PROFILE) console.log(report.join("\n"));
    // Generous bounds: they catch an accidental 10x, not machine-to-machine noise.
    expect(perLine.arithmetic).toBeLessThan(400);
    expect(perLine.money).toBeLessThan(600);
  });
});
