import { signal } from "@preact/signals";
import { backend, type DocMeta } from "../backend";
import { WELCOME_NAME, welcomeSheet } from "../data/welcome";
import { settings, update } from "./settings";

// Sheets are plain text files in one folder. This module keeps the list, the open sheet, and
// autosaves edits a moment after typing stops.

export const docs = signal<DocMeta[]>([]);
export const currentDoc = signal<string | null>(null);
export const docsReady = signal(false);
/** Bumped when the open sheet's text was replaced from disk and the editor must reload it. */
export const reloadTick = signal(0);

const texts = new Map<string, string>();
const pending = new Map<string, string>();
let saveTimer: ReturnType<typeof setTimeout> | undefined;

const byRecency = (a: DocMeta, b: DocMeta) =>
  Number(b.pinned) - Number(a.pinned) || b.modified - a.modified || a.name.localeCompare(b.name);

export async function refreshDocs() {
  docs.value = (await backend.listDocs()).sort(byRecency);
}

export function textOf(name: string): string {
  return pending.get(name) ?? texts.get(name) ?? "";
}

export async function initDocs() {
  await refreshDocs();
  if (docs.value.length === 0 && !settings.value.onboarded) {
    await backend.writeDoc(WELCOME_NAME, welcomeSheet());
    await backend.setPinned(WELCOME_NAME, true);
    await refreshDocs();
  }
  if (!settings.value.onboarded) update({ onboarded: true });
  const last = settings.value.lastDoc;
  const first = docs.value.find((d) => d.name === last) ?? docs.value[0];
  if (first) await openDoc(first.name);
  docsReady.value = true;
}

export async function openDoc(name: string) {
  if (!texts.has(name)) texts.set(name, await backend.readDoc(name));
  currentDoc.value = name;
  if (settings.value.lastDoc !== name) update({ lastDoc: name });
}

/** Record an edit; it is written to disk shortly after typing stops. */
export function noteEdit(name: string, text: string) {
  if (textOf(name) === text) return;
  pending.set(name, text);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flushSaves(), 400);
}

export async function flushSaves() {
  clearTimeout(saveTimer);
  const batch = [...pending];
  pending.clear();
  for (const [name, text] of batch) {
    texts.set(name, text);
    try {
      await backend.writeDoc(name, text);
      const now = Date.now();
      docs.value = docs.value.map((d) => (d.name === name ? { ...d, modified: now } : d));
    } catch {
      // Keep the edit queued so that the next attempt retries it.
      if (!pending.has(name)) pending.set(name, text);
    }
  }
}

const INVALID = /[\\/:*?"<>|\u0000-\u001f]/;

/** Why a sheet name can't be used, or null when it is fine. Names are file names. */
export function nameProblem(name: string, except?: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "A sheet needs a name";
  if (trimmed.length > 80) return "That name is too long";
  if (INVALID.test(trimmed) || trimmed.startsWith(".") || trimmed.endsWith(".")) {
    return "Names can't contain \\ / : * ? \" < > | or start or end with a dot";
  }
  const lower = trimmed.toLowerCase();
  if (docs.value.some((d) => d.name.toLowerCase() === lower && d.name !== except)) {
    return "A sheet with that name already exists";
  }
  return null;
}

function uniqueName(base: string): string {
  const taken = new Set(docs.value.map((d) => d.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

export async function createDoc(base = "Untitled", text = ""): Promise<string> {
  await flushSaves();
  const name = uniqueName(base);
  await backend.writeDoc(name, text);
  texts.set(name, text);
  await refreshDocs();
  await openDoc(name);
  return name;
}

export async function renameDoc(from: string, to: string): Promise<string | null> {
  const name = to.trim();
  if (name === from) return null;
  const problem = nameProblem(name, from);
  if (problem) return problem;
  await flushSaves();
  try {
    await backend.renameDoc(from, name);
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
  texts.set(name, texts.get(from) ?? "");
  texts.delete(from);
  await refreshDocs();
  if (currentDoc.value === from) await openDoc(name);
  return null;
}

export async function duplicateDoc(name: string) {
  await flushSaves();
  if (!texts.has(name)) texts.set(name, await backend.readDoc(name));
  return createDoc(`${name} copy`, textOf(name));
}

export async function deleteDoc(name: string) {
  pending.delete(name);
  await backend.deleteDoc(name);
  texts.delete(name);
  await refreshDocs();
  if (currentDoc.value === name) {
    const next = docs.value[0];
    if (next) await openDoc(next.name);
    else currentDoc.value = null;
  }
}

export async function togglePin(name: string) {
  const doc = docs.value.find((d) => d.name === name);
  if (!doc) return;
  await backend.setPinned(name, !doc.pinned);
  await refreshDocs();
}

/**
 * Pick up changes made outside the app (a sync client, another editor). The open sheet is
 * reloaded only when there are no unsaved edits to lose.
 */
export async function syncFromDisk() {
  const before = new Map(docs.value.map((d) => [d.name, d.modified]));
  await refreshDocs();
  for (const doc of docs.value) {
    if (pending.has(doc.name) || !texts.has(doc.name)) continue;
    if (before.get(doc.name) === doc.modified) continue;
    const text = await backend.readDoc(doc.name);
    if (text === texts.get(doc.name)) continue;
    texts.set(doc.name, text);
    if (doc.name === currentDoc.value) reloadTick.value++;
  }
  const open = currentDoc.value;
  if (open && !docs.value.some((d) => d.name === open)) {
    texts.delete(open);
    const next = docs.value[0];
    if (next) await openDoc(next.name);
    else currentDoc.value = null;
  }
}
