import { useEffect, useRef, useState } from "preact/hooks";
import { actions } from "../actions";
import { backend, type DocMeta, type SearchHit } from "../backend";
import { editor } from "../editor/Editor";
import { EXPORT_FORMATS } from "../lib/export";
import {
  currentDoc,
  deleteDoc,
  docs,
  duplicateDoc,
  openDoc,
  renameDoc,
  togglePin,
} from "../state/docs";
import { openMenu, showToast } from "../state/ui";
import { Icon, IconButton } from "./Icon";

/** The sheet whose name is being edited in place. */
function DocRow({
  doc,
  renaming,
  onRename,
}: {
  doc: DocMeta;
  renaming: boolean;
  onRename: (on: boolean) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const active = currentDoc.value === doc.name;

  useEffect(() => {
    if (renaming) {
      input.current?.focus();
      input.current?.select();
    } else setError(null);
  }, [renaming]);

  const commit = async () => {
    const problem = await renameDoc(doc.name, input.current?.value ?? doc.name);
    if (problem) setError(problem);
    else onRename(false);
  };

  const showMenu = (at: Element | { x: number; y: number }) =>
    openMenu(at, [
      { label: "Rename", run: () => onRename(true) },
      { label: "Duplicate", run: () => void duplicateDoc(doc.name) },
      { label: doc.pinned ? "Unpin" : "Pin to top", run: () => void togglePin(doc.name) },
      { label: "", separator: true },
      ...EXPORT_FORMATS.map((f) => ({
        label: `Export as ${f.label}…`,
        run: () => void actions.exportSheet(f.id, doc.name),
      })),
      { label: "", separator: true },
      {
        label: "Delete",
        danger: true,
        run: () => {
          void deleteDoc(doc.name);
          showToast(`Deleted “${doc.name}”`);
        },
      },
    ]);

  if (renaming) {
    return (
      <div>
        <div class="doc" aria-current={active}>
          <input
            ref={input}
            class="input doc-rename"
            aria-label="Sheet name"
            aria-invalid={error !== null}
            defaultValue={doc.name}
            onKeyDown={(e) => {
              if (e.key === "Enter") void commit();
              else if (e.key === "Escape") onRename(false);
              e.stopPropagation();
            }}
            onBlur={() => void commit()}
          />
        </div>
        {error && (
          <div class="doc-error" role="alert">
            {error}
          </div>
        )}
      </div>
    );
  }
  return (
    <div
      class="doc"
      aria-current={active}
      onContextMenu={(e) => {
        e.preventDefault();
        showMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <button
        type="button"
        class="doc-name"
        style={{ textAlign: "left", height: "32px", color: "inherit" }}
        onClick={() => void openDoc(doc.name).then(() => editor.focus())}
        onDblClick={() => onRename(true)}
        onKeyDown={(e) => {
          if (e.key === "F2") onRename(true);
        }}
      >
        {doc.name}
      </button>
      {doc.pinned && <Icon name="pin" class="doc-pin" />}
      <IconButton
        icon="more"
        label={`Actions for ${doc.name}`}
        class="doc-more"
        tooltipSide="top"
        onClick={(e) => showMenu(e.currentTarget as Element)}
      />
    </div>
  );
}

function highlight(text: string, query: string) {
  const at = text.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length)}
    </>
  );
}

export function Sidebar() {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const q = query.trim();

  // Search across every sheet's contents, a moment after typing stops.
  useEffect(() => {
    if (!q) return setHits([]);
    let live = true;
    const timer = setTimeout(() => {
      void backend.searchDocs(q).then((found) => live && setHits(found));
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, docs.value]);

  useEffect(() => {
    const focus = () => {
      search.current?.focus();
      search.current?.select();
    };
    window.addEventListener("numy:search", focus);
    return () => window.removeEventListener("numy:search", focus);
  }, []);

  const list = docs.value;
  const named = q ? list.filter((d) => d.name.toLowerCase().includes(q.toLowerCase())) : list;
  const pinned = named.filter((d) => d.pinned);
  const rest = named.filter((d) => !d.pinned);
  const row = (doc: DocMeta) => (
    <DocRow
      key={doc.name}
      doc={doc}
      renaming={renaming === doc.name}
      onRename={(on) => setRenaming(on ? doc.name : null)}
    />
  );

  return (
    <aside class="sidebar" aria-label="Sheets">
      <div class="sidebar-head">
        <div class="search">
          <Icon name="search" />
          <input
            ref={search}
            class="input"
            type="text"
            placeholder="Search sheets"
            aria-label="Search sheets"
            value={query}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setQuery("");
                editor.focus();
              }
            }}
          />
        </div>
      </div>
      <nav class="doc-list" aria-label="Sheet list">
        {list.length === 0 && (
          <div class="sidebar-empty">
            No sheets yet.
            <br />
            <button
              type="button"
              class="btn btn-primary"
              style={{ marginTop: "12px" }}
              onClick={actions.newSheet}
            >
              New sheet
            </button>
          </div>
        )}
        {pinned.length > 0 && <div class="doc-section">Pinned</div>}
        {pinned.map(row)}
        {pinned.length > 0 && rest.length > 0 && <div class="doc-section">Sheets</div>}
        {rest.map(row)}
        {q && hits.length > 0 && <div class="doc-section">In sheets</div>}
        {q &&
          hits.map((hit) => (
            <button
              type="button"
              class="hit"
              key={`${hit.name}:${hit.line}`}
              onClick={() => void openDoc(hit.name).then(() => editor.goToLine(hit.line + 1))}
            >
              <span class="hit-text">{highlight(hit.text.trim(), q)}</span>
              <span class="hit-where">
                {hit.name} · line {hit.line + 1}
              </span>
            </button>
          ))}
        {q && named.length === 0 && hits.length === 0 && list.length > 0 && (
          <div class="sidebar-empty">Nothing matches “{q}”.</div>
        )}
      </nav>
    </aside>
  );
}
