import { expect, test } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import type { Box } from "./capture.spec";
import { captureName, OUT_DIR, SCREENS, THEMES } from "./screens";

// The two engines must agree: every measured element in the same place (within a pixel), and
// the pictures the same apart from the way each engine anti-aliases text.

/** Elements may differ by this many pixels in position or size (sub-pixel text metrics). */
const GEOMETRY_TOLERANCE = 1;
/** Colour distance (0–1) below which two pixels count as the same; absorbs anti-aliasing. */
const PIXEL_THRESHOLD = 0.25;
/** Share of pixels allowed to differ beyond that, over the whole picture. */
const MAX_DIFF_RATIO = 0.015;
/**
 * …and within any one 32 px tile. Anti-aliasing spreads thinly (about 12% in the densest text);
 * a missing control, a different colour or a fallback font concentrates in a few tiles.
 */
const TILE = 32;
const MAX_TILE_RATIO = 0.25;

for (const screen of SCREENS) {
  for (const theme of THEMES) {
    test(`${screen.id} · ${theme} matches across engines`, () => {
      const read = (engine: string, ext: string) =>
        readFileSync(join(OUT_DIR, captureName(screen, theme, engine, ext)));

      const a: Box[] = JSON.parse(read("chromium", "json").toString());
      const b: Box[] = JSON.parse(read("webkit", "json").toString());
      expect(b.map((x) => `${x.selector}#${x.index}`)).toEqual(
        a.map((x) => `${x.selector}#${x.index}`),
      );
      for (let i = 0; i < a.length; i++) {
        const where = `${a[i].selector} #${a[i].index} “${a[i].text}”`;
        expect(b[i].text, where).toBe(a[i].text);
        for (const key of ["x", "y", "width", "height"] as const) {
          expect(
            Math.abs(a[i][key] - b[i][key]),
            `${where}: ${key} ${a[i][key]} vs ${b[i][key]}`,
          ).toBeLessThanOrEqual(GEOMETRY_TOLERANCE);
        }
      }

      const chromium = PNG.sync.read(read("chromium", "png"));
      const webkit = PNG.sync.read(read("webkit", "png"));
      expect([webkit.width, webkit.height]).toEqual([chromium.width, chromium.height]);
      const diff = new PNG({ width: chromium.width, height: chromium.height });
      const differing = pixelmatch(
        chromium.data,
        webkit.data,
        diff.data,
        chromium.width,
        chromium.height,
        {
          threshold: PIXEL_THRESHOLD,
        },
      );
      writeFileSync(join(OUT_DIR, captureName(screen, theme, "diff")), PNG.sync.write(diff));
      const ratio = differing / (chromium.width * chromium.height);
      expect(ratio, `${(ratio * 100).toFixed(2)}% of pixels differ`).toBeLessThanOrEqual(
        MAX_DIFF_RATIO,
      );

      const mask = new PNG({ width: chromium.width, height: chromium.height });
      pixelmatch(chromium.data, webkit.data, mask.data, chromium.width, chromium.height, {
        threshold: PIXEL_THRESHOLD,
        diffMask: true,
      });
      let worst = { ratio: 0, x: 0, y: 0 };
      for (let ty = 0; ty < mask.height; ty += TILE) {
        for (let tx = 0; tx < mask.width; tx += TILE) {
          let n = 0;
          for (let y = ty; y < Math.min(ty + TILE, mask.height); y++) {
            for (let x = tx; x < Math.min(tx + TILE, mask.width); x++) {
              if (mask.data[(y * mask.width + x) * 4 + 3] > 0) n++;
            }
          }
          if (n / (TILE * TILE) > worst.ratio) worst = { ratio: n / (TILE * TILE), x: tx, y: ty };
        }
      }
      expect(
        worst.ratio,
        `the tile at ${worst.x},${worst.y} differs in ${(worst.ratio * 100).toFixed(1)}% of its pixels`,
      ).toBeLessThanOrEqual(MAX_TILE_RATIO);
    });
  }
}
