import { DEFAULT_SETTINGS } from "@muny/engine";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { exportRows } from "../src/lib/export";
import { buildPdf, paperFor } from "../src/lib/pdf";

const font = (name: string) =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../src/assets/pdf/${name}`, import.meta.url))),
  );
const fonts = {
  regular: font("Inter-Regular.ttf"),
  semibold: font("Inter-SemiBold.ttf"),
  mono: font("JetBrainsMonoNL-Regular.ttf"),
};
const env = {
  settings: DEFAULT_SETTINGS,
  now: Date.UTC(2026, 10, 27, 15),
  timeZone: "America/New_York",
  prices: { get: () => undefined, version: () => 0 },
};
const SHEET = `# Trip to Lisbon
flights = $420 * 2
hotel: 135 * 4
// split three ways
prev / 3

20% of 150
72 °F in °C
solve cos(x) = x
a note in another script: 日本語 ✓ and a tab\there
${"a very long line of notes that has to wrap because it is much wider than the page ".repeat(3)}`;

describe("PDF export", () => {
  it("lays a sheet out on one page, with a title and embedded fonts", async () => {
    const bytes = await buildPdf("Trip to Lisbon", exportRows(SHEET, env), fonts, {
      date: "27 Nov 2026",
    });
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toBe("Trip to Lisbon");
    const { width, height } = doc.getPage(0).getSize();
    expect([Math.round(width), Math.round(height)]).toEqual([595, 842]);
    // Fonts are subsets: the file stays small.
    expect(bytes.length).toBeLessThan(120_000);
    // Kept for a human to look at: see docs/evidence.
    if (process.env.PDF_OUT) writeFileSync(process.env.PDF_OUT, bytes);
  });

  it("continues on further pages and numbers them", async () => {
    const long = Array.from({ length: 180 }, (_, i) => `${i + 1} * 12`).join("\n");
    const bytes = await buildPdf("Long", exportRows(long, env), fonts, { paper: "letter" });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(3);
    expect(Math.round(doc.getPage(0).getSize().width)).toBe(612);
  });

  it("survives an empty sheet and characters the fonts do not have", async () => {
    const empty = await buildPdf("Empty", exportRows("", env), fonts);
    expect((await PDFDocument.load(empty)).getPageCount()).toBe(1);
    const odd = await buildPdf("表 🙂", exportRows("😀 = 5\n😀 * 2", env), fonts);
    expect((await PDFDocument.load(odd)).getPageCount()).toBe(1);
  });

  it("uses Letter paper where that is the norm", () => {
    expect(paperFor("en-US")).toBe("letter");
    expect(paperFor("en-CA")).toBe("letter");
    expect(paperFor("en-GB")).toBe("a4");
    expect(paperFor("de-DE")).toBe("a4");
    expect(paperFor("en")).toBe("a4");
  });
});
