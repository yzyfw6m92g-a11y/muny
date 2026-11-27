import { evaluateSheet, type EvalEnv, type LineResult } from "@muny/engine";

// Sheets leave the app as plain text, Markdown, CSV or PDF. Every format carries the results
// as they were on screen at the moment of export.

export type ExportFormat = "txt" | "md" | "csv" | "pdf";

export const EXPORT_FORMATS: { id: ExportFormat; label: string; extension: string }[] = [
  { id: "txt", label: "Text", extension: "txt" },
  { id: "md", label: "Markdown", extension: "md" },
  { id: "csv", label: "CSV", extension: "csv" },
  { id: "pdf", label: "PDF", extension: "pdf" },
];

export interface ExportRow {
  line: string;
  result: string;
  kind: "blank" | "header" | "text" | "calc";
}

function shown(r: LineResult): string {
  if (r.kind !== "value" || !r.text) return "";
  return (r.approx && !r.text.includes("≈") ? "≈ " : "") + r.text;
}

/** One row per line of the sheet, paired with its result. */
export function exportRows(text: string, env: EvalEnv): ExportRow[] {
  const lines = text.replace(/\n+$/, "").split("\n");
  const results = evaluateSheet(lines.join("\n"), env).lines;
  return lines.map((line, i) => {
    const result = shown(results[i]);
    const trimmed = line.trim();
    const kind = !trimmed ? "blank" : trimmed.startsWith("#") ? "header" : result ? "calc" : "text";
    return { line, result, kind };
  });
}

/** Plain text with the results in a right-hand column, like the sheet itself. */
export function toText(rows: ExportRow[]): string {
  const width = Math.min(
    Math.max(...rows.filter((r) => r.result).map((r) => r.line.length), 0),
    60,
  );
  return (
    rows
      .map((r) => (r.result ? `${r.line.padEnd(width)}    ${r.result}` : r.line).trimEnd())
      .join("\n") + "\n"
  );
}

/** A line with its result, for "copy line with result". */
export function lineWithResult(line: string, result: string): string {
  return result ? `${line.trim()} = ${result}` : line.trim();
}

const mdCell = (s: string) => s.trim().replace(/\\/g, "\\\\").replace(/\|/g, "\\|");

/** Markdown: headers become headings, runs of calculations become two-column tables. */
export function toMarkdown(title: string, rows: ExportRow[]): string {
  const out: string[] = [];
  const first = rows.find((r) => r.kind !== "blank");
  const titled = first?.kind === "header" && first.line.replace(/^#+\s*/, "").trim() === title;
  if (!titled) out.push(`# ${title}`, "");
  let inTable = false;
  const endTable = () => {
    if (inTable) out.push("");
    inTable = false;
  };
  for (const r of rows) {
    if (r.kind === "blank") {
      endTable();
      continue;
    }
    if (r.kind === "header") {
      endTable();
      const text = r.line.replace(/^#+\s*/, "").trim();
      out.push(`${out.length === 0 ? "#" : "##"} ${text}`, "");
      continue;
    }
    if (!inTable) {
      out.push("| | |", "|:--|--:|");
      inTable = true;
    }
    const comment = /^\s*\/\//.test(r.line);
    const line = comment
      ? `_${mdCell(r.line.replace(/^\s*\/\/\s*/, ""))}_`
      : `\`${r.line.trim().replace(/`/g, "'")}\``;
    out.push(`| ${line} | ${r.result ? `**${mdCell(r.result)}**` : ""} |`);
  }
  return (
    out
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trimEnd() + "\n"
  );
}

/** Byte-order mark: tells spreadsheet apps the file is UTF-8. */
const BOM = String.fromCharCode(0xfeff);

const csvCell = (s: string) =>
  /[",\n\r]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;

/** CSV with a header row. Starts with a byte-order mark so that spreadsheets read it as UTF-8. */
export function toCsv(rows: ExportRow[]): string {
  const body = rows
    .map((r, i) => ({ r, n: i + 1 }))
    .filter(({ r }) => r.kind !== "blank")
    .map(({ r, n }) => [String(n), csvCell(r.line), csvCell(r.result)].join(","));
  return `${BOM}${["Line,Expression,Result", ...body].join("\r\n")}\r\n`;
}
