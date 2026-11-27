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
  /** Window size, when the screen is not the main window. */
  viewport?: { width: number; height: number };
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

const SETTINGS_GEOMETRY = [
  ".dialog",
  ".dialog-head",
  ".settings-nav > *",
  ".settings-pane",
  ".row",
  ".row > *",
  ".row .input",
  ".row .select",
  ".row .btn",
  ".note",
];

const openSettings = (tab?: string) => async (page: Page) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.locator(".settings").waitFor();
  if (tab) await page.locator(".settings-nav").getByText(tab, { exact: true }).click();
  // The General pane shows the sheets folder, which arrives a moment after the pane.
  else await page.locator(".settings-pane .mono").filter({ hasText: /\S/ }).first().waitFor();
};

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
  {
    id: "live-price-hover",
    params: { platform: "macos" },
    setup: async (page) => {
      await openSheet("Trip to Lisbon")(page);
      await page.locator(".res-live").first().hover();
      await page.locator(".tooltip .tip-rows").waitFor();
    },
    geometry: [".tooltip", ".tooltip .tip-main", ".tooltip .tip-rows > * > *", ".cm-line", ".res"],
  },
  {
    id: "ai-reading",
    params: { platform: "windows", llm: "1" },
    setup: async (page) => {
      await openSheet("Trip to Lisbon")(page);
      const toEnd = () =>
        page.locator(".cm-scroller").evaluate((el) => (el.scrollTop = el.scrollHeight));
      await toEnd();
      // The three plain-English lines at the end, each with how it was read.
      await page.locator("[data-ghost-line] b").nth(2).waitFor();
      // Each reading added a line; go to the end again now that the page has its final height.
      await toEnd();
      await page.waitForFunction(() => {
        const el = document.querySelector(".cm-scroller")!;
        return Math.abs(el.scrollTop + el.clientHeight - el.scrollHeight) < 1;
      });
    },
    geometry: [".ghost", ".ghost-ai", ".cm-line", ".res"],
  },
  {
    id: "settings-general",
    params: { platform: "macos" },
    setup: openSettings(),
    geometry: SETTINGS_GEOMETRY,
  },
  {
    id: "settings-live-data",
    params: { platform: "windows" },
    setup: openSettings("Live data"),
    geometry: SETTINGS_GEOMETRY,
  },
  {
    id: "settings-ai",
    params: { platform: "windows" },
    setup: openSettings("AI assist"),
    geometry: SETTINGS_GEOMETRY,
  },
  {
    id: "shortcuts",
    params: { platform: "windows" },
    setup: async (page) => {
      await page.getByRole("button", { name: "Shortcuts", exact: true }).click();
      await page.locator(".cheats").waitFor();
    },
    geometry: [".dialog", ".dialog-head", ".cheat"],
  },
  {
    id: "keypad",
    params: { platform: "macos" },
    setup: async (page) => {
      await page.getByRole("button", { name: "Show keypad" }).click();
      await page.locator(".keys").waitFor();
    },
    geometry: [".keypad", ".keypad-head > *", ".keys > *", ".cm-line", ".res"],
  },
  {
    id: "stock-source-prompt",
    params: { platform: "macos", stocks: "ask" },
    setup: async (page) => {
      await page.getByRole("button", { name: "New sheet" }).click();
      await page.locator(".cm-content").click();
      await page.keyboard.type("10 AAPL");
      await page.locator(".banner").waitFor();
    },
    geometry: [".banner", ".banner > *", ".cm-line", ".res"],
  },
  {
    id: "quick-entry",
    path: "/quick.html",
    params: { platform: "windows" },
    viewport: { width: 640, height: 88 },
    setup: async (page) => {
      await page.getByLabel("Calculation").fill("120 EUR in USD + 15%");
      await page.locator(".quick-result:not(.is-muted)").waitFor();
    },
    geometry: [".quick-box", ".quick-row > *", ".quick-hint > *"],
  },
];

export const captureName = (screen: Screen, theme: Theme, engine: string, ext = "png") =>
  `${screen.id}.${theme}.${engine}.${ext}`;
