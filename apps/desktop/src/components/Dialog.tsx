import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { IconButton } from "./Icon";

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ComponentChildren;
  footer?: ComponentChildren;
  small?: boolean;
  /** Fill the body edge to edge (the settings layout brings its own padding). */
  flush?: boolean;
}

const FOCUSABLE =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), [tabindex="0"]';

/** A modal panel: focus stays inside it, Escape closes it, focus returns where it came from. */
export function Dialog({ title, onClose, children, footer, small, flush }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null);

  // Before the next paint, not after it: the dialog must have the focus and be listening for
  // Escape by the time it can be seen, or a quick key press goes to whatever was behind it.
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const panel = ref.current!;
    (panel.querySelector<HTMLElement>("[data-autofocus]") ?? panel).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.offsetParent !== null,
      );
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      before?.focus?.();
    };
  }, []);

  return (
    <div
      class="scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        class={`dialog${small ? " dialog-small" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <div class="dialog-head">
          <h2>{title}</h2>
          <IconButton icon="close" label="Close" shortcut="Esc" onClick={onClose} />
        </div>
        {flush ? children : <div class="dialog-body">{children}</div>}
        {footer && <div class="dialog-foot">{footer}</div>}
      </div>
    </div>
  );
}
