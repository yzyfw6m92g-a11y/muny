import { isMac } from "../platform";

// One table of shortcuts: it drives the key handling, the cheat sheet and every tooltip.
// `Mod` is ⌘ on macOS and Ctrl on Windows; everything else is identical on both.

export interface Shortcut {
  id: string;
  keys: string;
  label: string;
  group: "Sheets" | "Editing" | "View" | "App";
}

export const SHORTCUTS: Shortcut[] = [
  { id: "newSheet", keys: "Mod+N", label: "New sheet", group: "Sheets" },
  { id: "search", keys: "Mod+F", label: "Search all sheets", group: "Sheets" },
  { id: "nextSheet", keys: "Mod+Alt+ArrowDown", label: "Next sheet", group: "Sheets" },
  { id: "prevSheet", keys: "Mod+Alt+ArrowUp", label: "Previous sheet", group: "Sheets" },
  { id: "exportSheet", keys: "Mod+E", label: "Export sheet…", group: "Sheets" },

  {
    id: "copyResult",
    keys: "Mod+Shift+C",
    label: "Copy the result of this line",
    group: "Editing",
  },
  {
    id: "copyLine",
    keys: "Mod+Shift+L",
    label: "Copy this line with its result",
    group: "Editing",
  },
  {
    id: "copySheet",
    keys: "Mod+Shift+A",
    label: "Copy the whole sheet with results",
    group: "Editing",
  },
  {
    id: "acceptAi",
    keys: "Tab",
    label: "Accept a suggestion or an AI translation",
    group: "Editing",
  },
  { id: "refresh", keys: "Mod+R", label: "Refresh live prices", group: "Editing" },

  { id: "toggleSidebar", keys: "Mod+\\", label: "Show or hide sheets", group: "View" },
  { id: "toggleKeypad", keys: "Mod+K", label: "Show or hide the keypad", group: "View" },
  { id: "zoomIn", keys: "Mod+=", label: "Larger text", group: "View" },
  { id: "zoomOut", keys: "Mod+-", label: "Smaller text", group: "View" },
  { id: "zoomReset", keys: "Mod+0", label: "Normal text size", group: "View" },

  { id: "settings", keys: "Mod+,", label: "Settings", group: "App" },
  { id: "shortcuts", keys: "Mod+/", label: "This list", group: "App" },
];

/** Does a key event match a combination such as `Mod+Shift+C`? */
export function matches(event: KeyboardEvent, keys: string): boolean {
  const parts = keys.split("+");
  const key = parts[parts.length - 1];
  const want = {
    mod: parts.includes("Mod"),
    shift: parts.includes("Shift"),
    alt: parts.includes("Alt"),
  };
  const mod = isMac ? event.metaKey : event.ctrlKey;
  const otherMod = isMac ? event.ctrlKey : event.metaKey;
  if (mod !== want.mod || otherMod || event.altKey !== want.alt) return false;
  // Shifted punctuation reports the shifted character, so compare by physical key where needed.
  const pressed = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const byCode: Record<string, string> = {
    "=": "Equal",
    "-": "Minus",
    "/": "Slash",
    "\\": "Backslash",
    ",": "Comma",
  };
  const hit =
    pressed === key.toLowerCase() ||
    event.key === key ||
    event.code === byCode[key] ||
    event.code === `Key${key}`;
  if (!hit) return false;
  // `Mod+=` is usually typed with Shift on keyboards where + shares the key.
  return want.shift === event.shiftKey || (key === "=" && !want.shift);
}

const MODIFIER_KEYS = new Set([
  "Shift",
  "Control",
  "Alt",
  "Meta",
  "OS",
  "Hyper",
  "Super",
  "AltGraph",
  "CapsLock",
]);

/**
 * Turn a key press into a global-hotkey string (`Alt+Shift+N`), or null while only modifiers
 * are held. A hotkey needs at least one of Ctrl/⌘/Alt so that it cannot swallow ordinary typing.
 */
export function hotkeyFromEvent(event: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  const mods: string[] = [];
  if (event.metaKey || event.ctrlKey) mods.push("CmdOrCtrl");
  if (event.altKey) mods.push("Alt");
  if (event.shiftKey) mods.push("Shift");
  if (!mods.some((m) => m !== "Shift")) return null;
  let key: string;
  if (/^Key[A-Z]$/.test(event.code)) key = event.code.slice(3);
  else if (/^Digit\d$/.test(event.code)) key = event.code.slice(5);
  else if (/^F\d{1,2}$/.test(event.code)) key = event.code;
  else if (event.code === "Space") key = "Space";
  else if (
    ["Equal", "Minus", "Comma", "Period", "Slash", "Semicolon", "Quote", "Backquote"].includes(
      event.code,
    )
  ) {
    key = {
      Equal: "=",
      Minus: "-",
      Comma: ",",
      Period: ".",
      Slash: "/",
      Semicolon: ";",
      Quote: "'",
      Backquote: "`",
    }[event.code]!;
  } else return null;
  return [...mods, key].join("+");
}
