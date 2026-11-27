import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  evaluateSheet,
  numbersIn,
  Sheet,
  usesOnlyNumbersFrom,
} from "../src/index";
import { FIXTURE_QUOTES, makeEnv, priceBook } from "./fixtures";

const ok = (line: string, expression: string) =>
  usesOnlyNumbersFrom(line, expression, DEFAULT_SETTINGS);

describe("numbers a translation may use", () => {
  it("accepts expressions built from the line's own figures", () => {
    expect(ok("tip 18% on $64.50 split 3 ways", "($64.50 + 18%) / 3")).toBe(true);
    expect(ok("how much are 12 shares of nvidia in pounds", "12 NVDA in GBP")).toBe(true);
    expect(ok("monthly payment on 400k at 6.5% over 30 years", "pmt(400k, 6.5%, 30 years)")).toBe(
      true,
    );
    // The same amount written another way is still the user's number.
    expect(ok("what is 400k plus 1,250", "400000 + 1250")).toBe(true);
    expect(ok("what is 400k plus 1,250", "400 thousand + 1250")).toBe(true);
    expect(ok("3 million divided by 12", "3,000,000 / 12")).toBe(true);
    expect(ok("meeting at 3pm in tokyo", "3pm in Tokyo")).toBe(true);
    expect(ok("what is 0x1F in decimal", "0x1F in dec")).toBe(true);
  });

  it("accepts numbers that the line spells out", () => {
    expect(ok("split 90 dollars three ways", "$90 / 3")).toBe(true);
    expect(ok("half of 250", "250 / 2")).toBe(true);
    expect(ok("half of 250", "0.5 * 250")).toBe(true);
    expect(ok("double 45 then add twenty five", "45 * 2 + 25")).toBe(true);
    expect(ok("a dozen eggs at $3.50 each", "12 * $3.50")).toBe(true);
    expect(ok("9 squared plus 2 cubed", "9^2 + 2^3")).toBe(true);
    expect(ok("three hundred and fifty divided by seven", "350 / 7")).toBe(true);
    expect(ok("two thousand five hundred euros in dollars", "2500 EUR in USD")).toBe(true);
    expect(ok("a quarter of 80", "80 / 4")).toBe(true);
    expect(ok("an hour and a half in minutes", "(1 + 0.5) hours in minutes")).toBe(true);
  });

  it("rejects a number the user never wrote", () => {
    // An invented price, an invented rate, an invented fact.
    expect(ok("how much are 12 shares of nvidia in pounds", "12 * 140 * 0.79")).toBe(false);
    expect(ok("convert 100 dollars to euros", "100 * 0.92")).toBe(false);
    expect(ok("how many days until christmas", "days until 25 Dec")).toBe(false);
    expect(ok("monthly payment on 400k at 6.5% over 30 years", "pmt(400k, 6.5%/12, 30*12)")).toBe(
      false,
    );
    expect(ok("tip on $64.50 split 3 ways", "($64.50 + 18%) / 3")).toBe(false);
    expect(ok("the speed of light in km/h", "299792458 m/s in km/h")).toBe(false);
  });

  it("lists the numbers in a text", () => {
    const list = (text: string, words = false) =>
      numbersIn(text, DEFAULT_SETTINGS, words).map((n) => n.toString());
    expect(list("pmt(400k, 6.5%, 30 years)")).toEqual(["400000", "6.5", "30"]);
    expect(list("at 15:30 on 2026-12-25")).toEqual(["15", "30", "2026", "12", "25"]);
    expect(list("twenty five", true)).toContain("25");
  });
});

describe("a translated line in a sheet", () => {
  const readings: Record<string, string> = {
    "how much are 12 shares of nvidia in pounds": "12 NVDA in GBP",
    "tip 18% on $64.50 split 3 ways": "($64.50 + 18%) / 3",
    "monthly payment on 400k at 6.5% over 30 years": "pmt(400k, 6.5%, 30 years)",
  };
  const env = (extra: Record<string, string> = {}, epoch = 0) => ({
    ...makeEnv(),
    epoch,
    translate: (line: string) => ({ ...readings, ...extra })[line],
  });

  it("is calculated by the engine and says how it was read", () => {
    const r = evaluateSheet(Object.keys(readings).join("\n"), env());
    // 12 × 140 USD = 1,680 USD; one pound is 1.25 USD.
    expect(r.lines[0]).toMatchObject({
      kind: "value",
      text: "£1,344.00",
      reading: "12 NVDA in GBP",
    });
    expect(r.lines[0].live?.map((ref) => ref.key).sort()).toEqual(["FX:GBP", "STOCK:NVDA"]);
    // 64.50 × 1.18 = 76.11, a third of which is 25.37.
    expect(r.lines[1]).toMatchObject({ kind: "value", text: "$25.37" });
    expect(r.lines[2]).toMatchObject({ kind: "value", text: "$2,528.27" });
  });

  it("shows nothing without a translation, and stays a candidate for one", () => {
    const r = evaluateSheet("tip 18% on $64.50 split 3 ways", makeEnv());
    expect(r.lines[0]).toMatchObject({ kind: "empty", language: true });
    expect(r.lines[0].reading).toBeUndefined();
  });

  it("shows nothing when the translation does not calculate", () => {
    const bad = {
      "what is the weight of 3 apples": "3 apples in kg",
      "price of 2 widgets": "2 * widgetPrice",
      "5 shares of nothing": "5 ZZZZQ",
    };
    // The market has never heard of ZZZZQ.
    const prices = priceBook({ ...FIXTURE_QUOTES, "STOCK:ZZZZQ": { error: "not_found" } });
    const r = evaluateSheet(Object.keys(bad).join("\n"), { ...env(bad), prices });
    for (const line of r.lines) expect(line).toMatchObject({ kind: "empty", language: true });
  });

  it("offers worded lines that fail to parse, and keeps their error without a translation", () => {
    const line = "40 hours at $28 per hour";
    const plain = evaluateSheet(line, makeEnv()).lines[0];
    expect(plain).toMatchObject({ kind: "error", language: true });
    const read = evaluateSheet(line, env({ [line]: "$28/hour * 40 hours" })).lines[0];
    expect(read).toMatchObject({
      kind: "value",
      text: "$1,120.00",
      reading: "$28/hour * 40 hours",
    });
    // A translation that does not calculate leaves the original complaint in place.
    const bad = evaluateSheet(line, env({ [line]: "40 hours at $28" })).lines[0];
    expect(bad).toMatchObject({ kind: "error", message: plain.message, language: true });
    // Ordinary mistakes are not sent anywhere.
    expect(evaluateSheet("2 +* 3", makeEnv()).lines[0].language).toBeUndefined();
    expect(evaluateSheet("rent * 12 + utilties", makeEnv()).lines[0].language).toBeUndefined();
  });

  it("never lets a translation define a name", () => {
    const r = evaluateSheet(
      "set the rate to 5 percent\nrate",
      env({ "set the rate to 5 percent": "rate = 5%" }),
    );
    expect(r.lines[0].kind).toBe("empty");
    expect(r.lines[1].kind).not.toBe("value");
  });

  it("can use the sheet's own names, and counts towards totals", () => {
    const text = "bill = $120\ntip 15 percent on the bill\nsum";
    const r = evaluateSheet(text, env({ "tip 15 percent on the bill": "bill * 15%" }));
    expect(r.lines[1]).toMatchObject({ kind: "value", text: "$18.00", reading: "bill * 15%" });
    expect(r.lines[2].text).toBe("$138.00");
  });

  it("waits for prices like any other line", () => {
    const empty = { get: () => undefined, version: () => 0 };
    const r = evaluateSheet("how much are 12 shares of nvidia in pounds", {
      ...env(),
      prices: empty,
    });
    expect(r.lines[0]).toMatchObject({ kind: "pending", reading: "12 NVDA in GBP" });
    expect(r.needed).toContain("STOCK:NVDA");
  });

  it("picks up a translation that arrives later", () => {
    const sheet = new Sheet();
    const lines = ["tip 18% on $64.50 split 3 ways"];
    expect(sheet.evaluateLines(lines, { ...makeEnv(), epoch: 1 }).lines[0].kind).toBe("empty");
    expect(sheet.evaluateLines(lines, env({}, 2)).lines[0].text).toBe("$25.37");
  });
});
