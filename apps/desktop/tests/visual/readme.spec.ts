import { test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { NOW } from "./screens";

// The pictures in the README. They are the real interface, rendered by the engine behind the
// macOS web view, with the stand-in data the visual tests use. Run with `npm run screenshots`.

const OUT = fileURLToPath(new URL("../../../../docs/screenshots", import.meta.url));
mkdirSync(OUT, { recursive: true });

async function open(
  page: Page,
  params: Record<string, string>,
  size = { width: 1040, height: 700 },
) {
  await page.setViewportSize(size);
  await page.clock.install({ time: NOW });
  await page.goto(`/?${new URLSearchParams(params)}`);
  await page.evaluate(() => document.fonts.ready);
  await page.locator(".cm-content").waitFor();
  await page.addStyleTag({
    content: `*, *::before, *::after { animation: none !important; transition: none !important; }
              .cm-cursorLayer { visibility: hidden !important; }`,
  });
}

/** The window buttons macOS draws in the title bar, where the app measures them to be. */
const trafficLights = (page: Page) =>
  page.addStyleTag({
    content: `.titlebar-lead::before {
      content: ""; position: absolute; left: 18px; top: 15px; width: 14px; height: 14px;
      border-radius: 50%; background: #ff5f57;
      box-shadow: 23px 0 0 #febc2e, 46px 0 0 #28c840;
    } .titlebar-lead { position: relative; }`,
  });

const shot = (page: Page, name: string) =>
  page.screenshot({ path: join(OUT, `${name}.png`), animations: "disabled", caret: "hide" });

test("sheet, dark, macOS", async ({ page }) => {
  await open(page, { platform: "macos", theme: "dark", llm: "1" }, { width: 1040, height: 1190 });
  await trafficLights(page);
  await page.locator(".doc-name", { hasText: "Trip to Lisbon" }).click();
  await page.locator("[data-ghost-line] b").nth(2).waitFor();
  await shot(page, "sheet-dark-macos");
});

test("sheet, light, Windows", async ({ page }) => {
  await open(page, { platform: "windows", theme: "light" });
  await page.locator(".res").first().waitFor();
  await shot(page, "sheet-light-windows");
});

test("live price hover", async ({ page }) => {
  await open(page, { platform: "macos", theme: "dark" }, { width: 1040, height: 420 });
  await trafficLights(page);
  await page.locator(".doc-name", { hasText: "Trip to Lisbon" }).click();
  await page.locator(".res-live").first().hover();
  await page.locator(".tooltip .tip-rows").waitFor();
  await shot(page, "live-price");
});

test("keypad", async ({ page }) => {
  await open(page, { platform: "macos", theme: "dark" });
  await trafficLights(page);
  await page.getByRole("button", { name: "Show keypad" }).click();
  await page.getByRole("tab", { name: "Scientific" }).click();
  await page.locator(".keys").waitFor();
  await shot(page, "keypad");
});

test("settings", async ({ page }) => {
  await open(page, { platform: "windows", theme: "light" });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.locator(".settings-nav").getByText("Live data", { exact: true }).click();
  await page.locator(".settings-pane .note").first().waitFor();
  await shot(page, "settings");
});

test("quick entry", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 88 });
  await page.clock.install({ time: NOW });
  await page.goto("/quick.html?theme=dark&platform=macos");
  await page.evaluate(() => document.fonts.ready);
  await page.getByLabel("Calculation").fill("120 EUR in USD + 15%");
  await page.locator(".quick-result:not(.is-muted)").waitFor();
  await shot(page, "quick-entry");
});
