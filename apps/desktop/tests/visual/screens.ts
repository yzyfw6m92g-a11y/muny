import type { Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

/** Where captures are written; uploaded as a CI artifact. */
export const OUT_DIR = fileURLToPath(new URL("./__out__", import.meta.url));

/** A fixed instant, so that dates, "updated 1 min ago" and quote timestamps never change. */
export const NOW = new Date("2026-11-27T15:00:00Z");

export const THEMES = ["dark", "light"] as const;
export type Theme = (typeof THEMES)[number];

export interface Screen {
  id: string;
  /** Which page to load. */
  path?: string;
  /** Extra URL parameters (`platform`, `offline`, `llm`, …). */
  params?: Record<string, string>;
  /** Bring the app into the state to capture. */
  setup?: (page: Page) => Promise<void>;
  /** Elements whose position and size must match between engines. */
  geometry: string[];
}

const SHEET_GEOMETRY = [
  ".titlebar",
  ".titlebar > *",
  ".titlebar-actions > *",
  ".sidebar",
  ".search",
  ".doc",
  ".cm-gutters",
  ".cm-line",
  ".res",
  ".footer > *",
];

const openSheet = (name: string) => async (page: Page) => {
  await page.locator(".doc-name", { hasText: name }).click();
  await page.locator(".res").first().waitFor();
};

export const SCREENS: Screen[] = [
  { id: "sheet-macos", params: { platform: "macos" }, geometry: SHEET_GEOMETRY },
  {
    id: "sheet-windows",
    params: { platform: "windows" },
    setup: openSheet("Trip to Lisbon"),
    geometry: [...SHEET_GEOMETRY, ".caption > *"],
  },
  {
    id: "sidebar-search",
    params: { platform: "windows" },
    setup: async (page) => {
      await page.getByLabel("Search sheets").first().fill("sum");
      await page.locator(".hit").first().waitFor();
    },
    geometry: [".sidebar", ".search", ".doc", ".doc-section", ".hit"],
  },
];

export const captureName = (screen: Screen, theme: Theme, engine: string, ext = "png") =>
  `${screen.id}.${theme}.${engine}.${ext}`;
