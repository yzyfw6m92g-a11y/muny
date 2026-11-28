import { COMPANIES } from "@muny/engine";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Company names in a sheet (`apple`, `home depot`) are read as the company's ticker. Each ticker
// must be one the app knows, or the line would ask a price source for a symbol that does not exist.

const tickers = new Set(
  (
    JSON.parse(
      readFileSync(fileURLToPath(new URL("../public/data/tickers.json", import.meta.url)), "utf8"),
    ) as [string, string][]
  ).map(([symbol]) => symbol),
);

describe("company names", () => {
  it.each(Object.entries(COMPANIES))("%s → %s is a listed ticker", (_name, symbol) => {
    expect(tickers.has(symbol)).toBe(true);
  });

  it("are written in lower case with single spaces, as the parser looks them up", () => {
    for (const name of Object.keys(COMPANIES)) expect(name).toBe(name.toLowerCase().trim());
    for (const name of Object.keys(COMPANIES)) expect(name).not.toMatch(/\s{2,}/);
  });
});
