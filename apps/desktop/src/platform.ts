export type Platform = "macos" | "windows" | "linux";

function detect(): Platform {
  // Tests and screenshots can force a platform: ?platform=windows
  const forced = new URLSearchParams(location.search).get("platform");
  if (forced === "macos" || forced === "windows" || forced === "linux") return forced;
  const ua = navigator.userAgent;
  if (/Mac/i.test(ua)) return "macos";
  if (/Win/i.test(ua)) return "windows";
  return "linux";
}

export const platform: Platform = detect();
export const isMac = platform === "macos";

/** True inside the desktop shell; false in a plain browser (development and visual tests). */
export const inTauri = "__TAURI_INTERNALS__" in window;

/** Shortcuts are the same on both platforms with ⌘ swapped for Ctrl. */
export const MOD = isMac ? "⌘" : "Ctrl";
export const SHIFT = isMac ? "⇧" : "Shift";
export const ALT = isMac ? "⌥" : "Alt";

/** Render a shortcut such as `Mod+Shift+K` the way this platform writes it. */
export function shortcutLabel(combo: string): string {
  const keys = combo.split("+").map((key) => {
    switch (key) {
      case "Mod":
      case "CmdOrCtrl":
        return MOD;
      case "Shift":
        return SHIFT;
      case "Alt":
        return ALT;
      case "Enter":
        return isMac ? "↵" : "Enter";
      case "Backspace":
        return isMac ? "⌫" : "Backspace";
      case "ArrowUp":
        return "↑";
      case "ArrowDown":
        return "↓";
      case "Tab":
        return isMac ? "⇥" : "Tab";
      case "Esc":
        return isMac ? "esc" : "Esc";
      default:
        return key.length === 1 ? key.toUpperCase() : key;
    }
  });
  return isMac ? keys.join("") : keys.join("+");
}

export function applyPlatformClass() {
  document.documentElement.dataset.platform = platform;
}
