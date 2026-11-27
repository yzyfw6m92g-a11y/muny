import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { ExportRow } from "./export";

// PDF export: the sheet as it looks in the app — text on the left, results on the right, in
// the app's own fonts. This file (and the PDF library with it) is loaded only when a PDF is
// asked for, so it costs nothing at start-up.

export interface PdfFonts {
  regular: Uint8Array;
  semibold: Uint8Array;
  mono: Uint8Array;
}

export interface PdfOptions {
  /** `a4` or `letter`. */
  paper?: "a4" | "letter";
  /** Shown in the footer. */
  date?: string;
  appName?: string;
}

const PAPER = { a4: [595.28, 841.89], letter: [612, 792] } as const;
const MARGIN = 56;
const INK = rgb(0.086, 0.086, 0.106);
const MUTED = rgb(0.42, 0.42, 0.47);
const RULE = rgb(0.86, 0.86, 0.89);
/** The light theme's accent: results are the one coloured thing on the page, as in the app. */
const ACCENT = rgb(0x5a / 255, 0x44 / 255, 0xdb / 255);

const SIZE = { title: 17, header: 12, body: 10.5, footer: 8 };
const LINE = 17;
const GAP = 18;

/** Letter where it is the everyday paper size, A4 everywhere else. */
export function paperFor(locale: string): "a4" | "letter" {
  return /-(US|CA|MX|PH|CL|CO|VE|PR)\b/i.test(locale) ? "letter" : "a4";
}

/** Characters the font cannot draw become a box rather than stopping the export. */
function drawable(font: PDFFont): (text: string) => string {
  const known = new Set(font.getCharacterSet());
  const stand = known.has(0x25a1) ? "□" : "?";
  return (text) => {
    let out = "";
    for (const ch of text.replace(/\t/g, "  ")) {
      const code = ch.codePointAt(0)!;
      out += known.has(code) ? ch : code < 32 ? "" : stand;
    }
    return out;
  };
}

/** Break text into lines no wider than `width`, at spaces where possible. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  if (font.widthOfTextAtSize(text, size) <= width) return [text];
  const lines: string[] = [];
  let current = "";
  const push = (piece: string) => {
    // A single word wider than the column is cut wherever it has to be.
    while (font.widthOfTextAtSize(piece, size) > width) {
      let cut = piece.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(piece.slice(0, cut), size) > width) cut--;
      lines.push(piece.slice(0, cut));
      piece = piece.slice(cut);
    }
    return piece;
  };
  // Words with the spaces that follow them. (No look-behind: older macOS web views lack it.)
  for (const word of text.match(/\S+\s*|\s+/g) ?? []) {
    if (font.widthOfTextAtSize(current + word, size) <= width) current += word;
    else {
      if (current.trim()) lines.push(current.trimEnd());
      current = push(word);
    }
  }
  if (current.trim()) lines.push(current.trimEnd());
  return lines.length ? lines : [""];
}

/** Lay a sheet out as a PDF. Pure: the fonts come in as bytes. */
export async function buildPdf(
  title: string,
  rows: ExportRow[],
  fonts: PdfFonts,
  options: PdfOptions = {},
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const appName = options.appName ?? "Numy";
  doc.setTitle(title);
  doc.setCreator(appName);
  doc.setProducer(appName);

  const [regular, semibold, mono] = await Promise.all([
    doc.embedFont(fonts.regular, { subset: true }),
    doc.embedFont(fonts.semibold, { subset: true }),
    doc.embedFont(fonts.mono, { subset: true }),
  ]);
  const clean = {
    regular: drawable(regular),
    semibold: drawable(semibold),
    mono: drawable(mono),
  };

  const [width, height] = PAPER[options.paper ?? "a4"];
  const right = width - MARGIN;
  const bottom = MARGIN + 22;
  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;
  const newPage = () => {
    page = doc.addPage([width, height]);
    pages.push(page);
    y = height - MARGIN;
  };
  const room = (needed: number) => {
    if (y - needed < bottom) newPage();
  };

  newPage();
  // The sheet's name, unless the sheet opens with that very heading.
  const first = rows.find((r) => r.kind !== "blank");
  const titled = first?.kind === "header" && first.line.replace(/^#+\s*/, "").trim() === title;
  const heading = clean.semibold(title);
  y -= SIZE.title;
  page.drawText(heading, { x: MARGIN, y, size: SIZE.title, font: semibold, color: INK });
  y -= 12;
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: right, y },
    thickness: 0.75,
    color: RULE,
  });
  y -= 10;

  // Results sit in a column as wide as the widest of them, as in the app.
  const results = rows.map((r) => clean.mono(r.result));
  const widest = Math.max(0, ...results.map((r) => mono.widthOfTextAtSize(r, SIZE.body)));
  const resultWidth = Math.min(widest, (right - MARGIN) * 0.45);
  const textWidth = right - MARGIN - (resultWidth ? resultWidth + GAP : 0);

  let skippedTitle = false;
  rows.forEach((row, i) => {
    if (row.kind === "blank") {
      y -= LINE * 0.6;
      return;
    }
    if (row.kind === "header") {
      const text = clean.semibold(row.line.replace(/^#+\s*/, "").trim());
      if (titled && !skippedTitle && row === first) {
        skippedTitle = true;
        return;
      }
      const lines = wrap(text, semibold, SIZE.header, right - MARGIN);
      room(LINE * lines.length + 8);
      y -= 6;
      for (const line of lines) {
        y -= LINE;
        page.drawText(line, { x: MARGIN, y, size: SIZE.header, font: semibold, color: INK });
      }
      y -= 2;
      return;
    }
    const comment = row.kind === "text";
    const lines = wrap(clean.mono(row.line.trimEnd()), mono, SIZE.body, textWidth);
    const result = wrap(results[i], mono, SIZE.body, resultWidth || 1);
    // Keep a line and its result on one page.
    room(LINE * Math.max(lines.length, result.length));
    const top = y;
    for (const line of lines) {
      y -= LINE;
      page.drawText(line, {
        x: MARGIN,
        y,
        size: SIZE.body,
        font: mono,
        color: comment ? MUTED : INK,
      });
    }
    if (results[i]) {
      let ry = top;
      for (const line of result) {
        ry -= LINE;
        const w = mono.widthOfTextAtSize(line, SIZE.body);
        page.drawText(line, { x: right - w, y: ry, size: SIZE.body, font: mono, color: ACCENT });
      }
      y = Math.min(y, ry);
    }
  });

  // Footer on every page: the sheet, the date, the page.
  pages.forEach((p, index) => {
    const left = clean.regular([title, options.date].filter(Boolean).join(" · "));
    const pageOf = `${index + 1} / ${pages.length}`;
    p.drawText(left, { x: MARGIN, y: MARGIN - 6, size: SIZE.footer, font: regular, color: MUTED });
    p.drawText(pageOf, {
      x: right - regular.widthOfTextAtSize(pageOf, SIZE.footer),
      y: MARGIN - 6,
      size: SIZE.footer,
      font: regular,
      color: MUTED,
    });
  });

  return doc.save();
}

async function bytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load a font for the PDF (${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
}

/** PDF export as the app uses it: loads the fonts, picks the paper, stamps today's date. */
export async function toPdf(title: string, rows: ExportRow[]): Promise<Uint8Array> {
  const [regular, semibold, mono] = await Promise.all([
    import("../assets/pdf/Inter-Regular.ttf?url").then((m) => bytes(m.default)),
    import("../assets/pdf/Inter-SemiBold.ttf?url").then((m) => bytes(m.default)),
    import("../assets/pdf/JetBrainsMonoNL-Regular.ttf?url").then((m) => bytes(m.default)),
  ]);
  const date = new Date().toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return buildPdf(
    title,
    rows,
    { regular, semibold, mono },
    {
      paper: paperFor(navigator.language),
      date,
      appName: __APP_NAME__,
    },
  );
}
