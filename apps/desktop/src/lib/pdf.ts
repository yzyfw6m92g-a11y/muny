import type { ExportRow } from "./export";

/** PDF export. Loaded on demand so that the PDF library costs nothing at start-up. */
export async function toPdf(_title: string, _rows: ExportRow[]): Promise<Uint8Array> {
  throw new Error("PDF export arrives with the app-shell milestone");
}
