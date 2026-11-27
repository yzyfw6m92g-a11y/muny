import type { ComponentChildren } from "preact";
import { shortcutLabel } from "../platform";
import { hideTooltip, showTooltip } from "../state/ui";

// A small original icon set: 16 px, 1.5 px strokes, round joins.

const PATHS = {
  sidebar:
    "M2.75 3.25h10.5a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1H2.75a1 1 0 0 1-1-1v-7.5a1 1 0 0 1 1-1ZM6 3.25v9.5",
  plus: "M8 3.25v9.5M3.25 8h9.5",
  search: "M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM10.4 10.4l3.1 3.1",
  settings:
    "M2.5 5h5.5M12 5h1.5M2.5 11H4M8 11h5.5M10 6.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM6 12.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z",
  keypad: "M4 4h.01M8 4h.01M12 4h.01M4 8h.01M8 8h.01M12 8h.01M4 12h.01M8 12h.01M12 12h.01",
  refresh: "M13 8a5 5 0 1 1-1.6-3.67M13.25 2.75v2.5h-2.5",
  pin: "M6 2.5h4l-.5 4 2 2.5h-7l2-2.5-.5-4ZM8 9v4.5",
  trash: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5 5 13h6l.5-8.5M6.75 7v3.5M9.25 7v3.5",
  copy: "M5.5 5.5h7v7h-7zM3.5 10.5v-7h7",
  export: "M8 10V2.5M5 5.5l3-3 3 3M3 9.5V13h10V9.5",
  close: "M4 4l8 8M12 4l-8 8",
  minimize: "M3.5 8h9",
  maximize: "M4 4h8v8H4z",
  restore: "M4 6h6v6H4zM6 6V4h6v6h-2",
  check: "M3.5 8.5l3 3 6-7",
  "chevron-right": "M6 3.5 10.5 8 6 12.5",
  "chevron-down": "M3.5 6 8 10.5 12.5 6",
  sparkle:
    "M8 2.5l1.3 3.2L12.5 7 9.3 8.3 8 11.5 6.7 8.3 3.5 7l3.2-1.3L8 2.5ZM12.5 11v2.5M11.25 12.25h2.5",
  more: "M3.5 8h.01M8 8h.01M12.5 8h.01",
  info: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12ZM8 7.25v3.5M8 5h.01",
  external: "M6.5 3.5h-3v9h9v-3M9 3.5h3.5V7M12.5 3.5l-5 5",
  keyboard: "M2 4.5h12v7H2zM4.5 7h.01M7 7h.01M9.5 7h.01M12 7h.01M5 9.5h6",
  folder: "M2 4.5a1 1 0 0 1 1-1h3L7.5 5H13a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-7.5Z",
  file: "M4 2.5h5l3 3v8H4zM9 2.5v3h3",
  backspace: "M6 3.5h7.5v9H6L2 8l4-4.5ZM8.5 6.5l3 3M11.5 6.5l-3 3",
  warning: "M8 2.5 14 13H2L8 2.5ZM8 6.5v3M8 11.5h.01",
  edit: "M3 13l.6-2.9 7.3-7.3 2.3 2.3-7.3 7.3L3 13Z",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, class: cls }: { name: IconName; class?: string }) {
  const bold = name === "more" || name === "keypad";
  return (
    <svg
      class={`icon${cls ? ` ${cls}` : ""}`}
      viewBox="0 0 16 16"
      aria-hidden="true"
      stroke-width={bold ? 2 : undefined}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** A label with its shortcut, as shown in tooltips. */
export function hint(label: string, shortcut?: string): ComponentChildren {
  return (
    <span>
      {label}
      {shortcut && <kbd>{shortcutLabel(shortcut)}</kbd>}
    </span>
  );
}

interface IconButtonProps {
  icon: IconName;
  label: string;
  shortcut?: string;
  pressed?: boolean;
  expanded?: boolean;
  disabled?: boolean;
  class?: string;
  tooltipSide?: "top" | "bottom" | "left";
  onClick: (event: MouseEvent) => void;
}

/** A square button with an icon, an accessible name, and a tooltip that shows its shortcut. */
export function IconButton(props: IconButtonProps) {
  return (
    <button
      type="button"
      class={`icon-btn${props.class ? ` ${props.class}` : ""}`}
      aria-label={props.label}
      aria-pressed={props.pressed}
      aria-expanded={props.expanded}
      disabled={props.disabled}
      onClick={(e) => {
        hideTooltip();
        props.onClick(e);
      }}
      onMouseEnter={(e) =>
        showTooltip(
          e.currentTarget,
          hint(props.label, props.shortcut),
          props.tooltipSide ?? "bottom",
        )
      }
      onMouseLeave={hideTooltip}
      onFocus={(e) => {
        if (e.currentTarget.matches(":focus-visible")) {
          showTooltip(
            e.currentTarget,
            hint(props.label, props.shortcut),
            props.tooltipSide ?? "bottom",
            0,
          );
        }
      }}
      onBlur={hideTooltip}
    >
      <Icon name={props.icon} />
    </button>
  );
}
