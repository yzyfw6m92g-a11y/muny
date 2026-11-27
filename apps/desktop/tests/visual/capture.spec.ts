import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { captureName, NOW, OUT_DIR, SCREENS, THEMES } from "./screens";

// Renders every key screen in this project's engine and saves a screenshot plus the geometry
// of its main elements. parity.spec.ts compares the two engines afterwards.

mkdirSync(OUT_DIR, { recursive: true });

export interface Box {
  selector: string;
  index: number;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

for (const screen of SCREENS) {
  for (const theme of THEMES) {
    test(`${screen.id} · ${theme}`, async ({ page }, testInfo) => {
      const engine = testInfo.project.name;
      if (screen.viewport) await page.setViewportSize(screen.viewport);
      await page.clock.install({ time: NOW });
      const params = new URLSearchParams({ theme, ...screen.params });
      await page.goto(`${screen.path ?? "/"}?${params}`);
      await page.evaluate(() => document.fonts.ready);
      if (!screen.path) await page.locator(".cm-content").waitFor();
      // Nothing may move while the picture is taken.
      await page.addStyleTag({
        content: `*, *::before, *::after { animation: none !important; transition: none !important; }
                  .cm-cursorLayer { visibility: hidden !important; }`,
      });
      await screen.setup?.(page);
      await expect(page.locator(".res-pending")).toHaveCount(0);

      // The bundled fonts must be the ones in use: no silent fallback to a system font.
      const fonts = await page.evaluate(() =>
        [...document.fonts]
          .filter((f) => f.status === "loaded")
          .map((f) => f.family.replace(/"/g, "")),
      );
      expect(fonts).toContain("Inter");
      if (!screen.path) expect(fonts).toContain("JetBrains Mono");

      const boxes = await page.evaluate((selectors) => {
        const out: Box[] = [];
        for (const selector of selectors) {
          let index = 0;
          document.querySelectorAll(selector).forEach((el) => {
            const r = el.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) return;
            // The editor only keeps lines near the window in the page, and how many it keeps
            // differs between engines; what is on screen is what must match.
            if (r.bottom <= 0 || r.top >= innerHeight) return;
            out.push({
              selector,
              index: index++,
              text: (el.textContent ?? "").trim().slice(0, 40),
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
            });
          });
        }
        return out;
      }, screen.geometry);
      expect(boxes.length).toBeGreaterThan(0);

      await page.screenshot({
        path: join(OUT_DIR, captureName(screen, theme, engine)),
        animations: "disabled",
        caret: "hide",
      });
      writeFileSync(
        join(OUT_DIR, captureName(screen, theme, engine, "json")),
        JSON.stringify(boxes, null, 1),
      );
    });
  }
}
