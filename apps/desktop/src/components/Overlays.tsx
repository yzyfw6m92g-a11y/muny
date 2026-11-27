import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { announcement, menu, toast, tooltip, type MenuItem } from "../state/ui";
import { shortcutLabel } from "../platform";

/** The tooltip, placed beside its anchor and kept inside the window. */
function Tooltip() {
  const state = tooltip.value;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!state || !ref.current) return setPos(null);
    const { width, height } = ref.current.getBoundingClientRect();
    const a = state.anchor;
    const gap = 8;
    let left: number;
    let top: number;
    if (state.side === "left") {
      left = a.left - width - gap;
      top = a.top + a.height / 2 - height / 2;
      if (left < gap) {
        left = a.left;
        top = a.bottom + gap;
      }
    } else {
      left = a.left + a.width / 2 - width / 2;
      top = state.side === "bottom" ? a.bottom + gap : a.top - height - gap;
      if (top < gap) top = a.bottom + gap;
      if (top + height > innerHeight - gap) top = a.top - height - gap;
    }
    left = Math.min(Math.max(left, gap), innerWidth - width - gap);
    top = Math.min(Math.max(top, gap), innerHeight - height - gap);
    setPos({ left, top });
  }, [state]);

  if (!state) return null;
  return (
    <div
      ref={ref}
      class="tooltip"
      role="tooltip"
      style={{
        left: `${pos?.left ?? 0}px`,
        top: `${pos?.top ?? 0}px`,
        visibility: pos ? "visible" : "hidden",
      }}
    >
      {state.content}
    </div>
  );
}

function Menu() {
  const state = menu.value;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const close = () => {
    const origin = menu.value?.origin;
    menu.value = null;
    origin?.focus?.();
  };

  useLayoutEffect(() => {
    if (!state || !ref.current) return setPos(null);
    const { width, height } = ref.current.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(state.x, innerWidth - width - 8)),
      top: Math.max(8, Math.min(state.y, innerHeight - height - 8)),
    });
    ref.current.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [state]);

  useEffect(() => {
    if (!state) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      const items = [
        ...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []),
      ];
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "Escape" || e.key === "Tab") close();
      else if (e.key === "ArrowDown") items[(at + 1) % items.length]?.focus();
      else if (e.key === "ArrowUp") items[(at - 1 + items.length) % items.length]?.focus();
      else if (e.key === "Home") items[0]?.focus();
      else if (e.key === "End") items[items.length - 1]?.focus();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    // Registered after the opening click has finished, or it would close the menu at once.
    const timer = setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", close);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", close);
    };
  }, [state]);

  if (!state) return null;
  const run = (item: MenuItem) => {
    close();
    item.run?.();
  };
  return (
    <div
      ref={ref}
      class="menu"
      role="menu"
      style={{
        left: `${pos?.left ?? 0}px`,
        top: `${pos?.top ?? 0}px`,
        visibility: pos ? "visible" : "hidden",
      }}
    >
      {state.items.map((item, i) =>
        item.separator ? (
          <div class="menu-sep" role="separator" key={i} />
        ) : (
          <button
            type="button"
            role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
            aria-checked={item.checked}
            class={`menu-item${item.danger ? " is-danger" : ""}`}
            disabled={item.disabled}
            key={i}
            onClick={() => run(item)}
          >
            <span>{item.label}</span>
            {item.checked && <span class="shortcut">✓</span>}
            {item.shortcut && <span class="shortcut">{shortcutLabel(item.shortcut)}</span>}
          </button>
        ),
      )}
    </div>
  );
}

function Toast() {
  const state = toast.value;
  if (!state) return null;
  return (
    <div class="toast" role="status" key={state.id}>
      <span class="toast-text">{state.text}</span>
      {state.action && (
        <button
          type="button"
          onClick={() => {
            state.action!.run();
            toast.value = null;
          }}
        >
          {state.action.label}
        </button>
      )}
    </div>
  );
}

/** Everything that floats above the app, plus the live region screen readers listen to. */
export function Overlays() {
  return (
    <>
      <Menu />
      <Toast />
      <Tooltip />
      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {announcement.value}
      </div>
    </>
  );
}
