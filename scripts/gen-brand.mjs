#!/usr/bin/env node
// Derives every icon from the SVG master (brand/logo.svg).
//
// The mark is two bars on a tile, so instead of scaling one bitmap down (which blurs the bars
// at small sizes) each size is redrawn with its geometry snapped to whole pixels.
//
//   node scripts/gen-brand.mjs
//
// Outputs: Tauri bundle icons (.icns built on Apple's icon grid, .ico with 16–256 px layers,
// PNGs), the monochrome menu-bar template, the Windows tray icon, the web favicon, and a
// brand/preview sheet for eyeballing the small sizes.

import sharp from "sharp";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const iconsDir = join(root, "apps/desktop/src-tauri/icons");
const publicDir = join(root, "apps/desktop/public");
const brandDir = join(root, "brand");
for (const dir of [iconsDir, publicDir]) mkdirSync(dir, { recursive: true });

// ── read the master ────────────────────────────────────────────────────────────────────────
const master = readFileSync(join(brandDir, "logo.svg"), "utf8");
function attrs(id) {
  const tag = new RegExp(`<rect id="${id}"([^>]*)/>`).exec(master);
  if (!tag) throw new Error(`brand/logo.svg: missing <rect id="${id}">`);
  const out = {};
  for (const m of tag[1].matchAll(/([a-z-]+)="([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}
const tile = attrs("tile");
const barTop = attrs("bar-top");
const barBottom = attrs("bar-bottom");
const unit = Number(tile.width);
export const brand = {
  tileColor: tile.fill,
  barColor: barTop.fill,
  tileRadius: Number(tile.rx) / unit,
  barWidth: Number(barTop.width) / unit,
  barHeight: Number(barTop.height) / unit,
  barGap: (Number(barBottom.y) - Number(barTop.y) - Number(barTop.height)) / unit,
};

// Apple's macOS icon grid: an 824 px tile centred on a 1024 px canvas.
const APPLE_GRID_MARGIN = 100 / 1024;

// ── geometry ───────────────────────────────────────────────────────────────────────────────
/** Snap the mark to the pixel grid of a `size`×`size` canvas. */
function geometry(size, margin = 0) {
  const offset = Math.round(size * margin);
  const side = size - 2 * offset;
  const sameParity = (a, b) => (a - b) % 2 === 0;

  const barH = Math.max(1, Math.round(side * brand.barHeight));
  let gap = Math.max(1, Math.round(side * brand.barGap));
  if (!sameParity(size, 2 * barH + gap)) gap += 2 * barH + gap + 1 <= side * 0.45 ? 1 : -1;
  gap = Math.max(1, gap);
  let barW = Math.round(side * brand.barWidth);
  if (!sameParity(size, barW)) barW += 1;

  const x = (size - barW) / 2;
  const y1 = (size - (2 * barH + gap)) / 2;
  const y2 = y1 + barH + gap;
  // Pill ends once there are pixels to spare; a hint of rounding below that keeps bars crisp.
  const barR = barH >= 4 ? barH / 2 : Math.min(0.75, barH / 2);
  return { size, offset, side, radius: side * brand.tileRadius, barH, barW, x, y1, y2, barR };
}

function iconSvg(size, { margin = 0 } = {}) {
  const g = geometry(size, margin);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect x="${g.offset}" y="${g.offset}" width="${g.side}" height="${g.side}" rx="${g.radius}" fill="${brand.tileColor}"/>
  <rect x="${g.x}" y="${g.y1}" width="${g.barW}" height="${g.barH}" rx="${g.barR}" fill="${brand.barColor}"/>
  <rect x="${g.x}" y="${g.y2}" width="${g.barW}" height="${g.barH}" rx="${g.barR}" fill="${brand.barColor}"/>
</svg>`;
}

/** Monochrome template: a solid tile with the equals sign knocked out. macOS tints it. */
function templateSvg(size) {
  const g = geometry(size, 1 / 18);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <mask id="m">
    <rect width="${size}" height="${size}" fill="#fff"/>
    <rect x="${g.x}" y="${g.y1}" width="${g.barW}" height="${g.barH}" rx="${g.barR}" fill="#000"/>
    <rect x="${g.x}" y="${g.y2}" width="${g.barW}" height="${g.barH}" rx="${g.barR}" fill="#000"/>
  </mask>
  <rect x="${g.offset}" y="${g.offset}" width="${g.side}" height="${g.side}" rx="${g.radius}" fill="#000" mask="url(#m)"/>
</svg>`;
}

const png = (svg) => sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();

// ── containers ─────────────────────────────────────────────────────────────────────────────
/** .ico with PNG-encoded layers (supported since Windows Vista). */
function ico(layers) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(layers.length, 4);
  const entries = [];
  let offset = 6 + 16 * layers.length;
  for (const { size, data } of layers) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...layers.map((l) => l.data)]);
}

/** .icns written by hand (used when `iconutil` is unavailable, i.e. off macOS). */
function icns(images) {
  const types = {
    16: "icp4",
    32: "icp5",
    64: "icp6",
    128: "ic07",
    256: "ic08",
    512: "ic09",
    1024: "ic10",
  };
  const chunks = [];
  for (const [size, type] of Object.entries(types)) {
    const data = images[size];
    const head = Buffer.alloc(8);
    head.write(type, 0, "ascii");
    head.writeUInt32BE(data.length + 8, 4);
    chunks.push(head, data);
  }
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(8);
  head.write("icns", 0, "ascii");
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

// ── build ──────────────────────────────────────────────────────────────────────────────────
const written = [];
function out(path, data) {
  writeFileSync(path, data);
  written.push(path.replace(root, ""));
}

// Full-bleed tile: Windows, Linux, web.
const flat = {};
for (const size of [16, 20, 24, 32, 40, 48, 64, 128, 256, 512])
  flat[size] = await png(iconSvg(size));
out(join(iconsDir, "32x32.png"), flat[32]);
out(join(iconsDir, "128x128.png"), flat[128]);
out(join(iconsDir, "128x128@2x.png"), flat[256]);
out(join(iconsDir, "icon.png"), flat[512]);
out(
  join(iconsDir, "icon.ico"),
  ico([16, 20, 24, 32, 40, 48, 64, 128, 256].map((size) => ({ size, data: flat[size] }))),
);
out(join(iconsDir, "tray.png"), flat[32]);

// macOS: Apple icon grid.
const mac = {};
for (const size of [16, 32, 64, 128, 256, 512, 1024]) {
  mac[size] = await png(iconSvg(size, { margin: APPLE_GRID_MARGIN }));
}
if (process.platform === "darwin") {
  const tmp = mkdtempSync(join(tmpdir(), "numy-iconset-"));
  const iconset = join(tmp, "icon.iconset");
  mkdirSync(iconset);
  for (const pt of [16, 32, 128, 256, 512]) {
    writeFileSync(join(iconset, `icon_${pt}x${pt}.png`), mac[pt]);
    writeFileSync(join(iconset, `icon_${pt}x${pt}@2x.png`), mac[pt * 2]);
  }
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", join(iconsDir, "icon.icns")]);
  rmSync(tmp, { recursive: true, force: true });
  written.push("apps/desktop/src-tauri/icons/icon.icns");
} else {
  out(join(iconsDir, "icon.icns"), icns(mac));
}

// Menu-bar template (18 pt, with @2x).
out(join(iconsDir, "tray-template.png"), await png(templateSvg(18)));
out(join(iconsDir, "tray-template@2x.png"), await png(templateSvg(36)));

// Web favicon: the master itself, plus a 32 px PNG fallback.
out(join(publicDir, "favicon.svg"), master);
out(join(publicDir, "favicon.png"), flat[32]);

// Preview sheet: every small size at 1× and magnified 8×, on dark and light, for review.
{
  const sizes = [16, 20, 24, 32, 48, 64];
  const zoom = 8;
  const pad = 16;
  const rowH = 64 * zoom + pad * 2;
  const width = sizes.reduce((w, s) => w + s * zoom + pad, pad) + 200;
  const composites = [];
  for (const [row, bg] of ["#111113", "#FBFBFC"].entries()) {
    composites.push({
      input: { create: { width, height: rowH, channels: 4, background: bg } },
      left: 0,
      top: row * rowH,
    });
    let x = pad;
    for (const s of sizes) {
      const big = await sharp(flat[s])
        .resize(s * zoom, s * zoom, { kernel: "nearest" })
        .png()
        .toBuffer();
      composites.push({ input: big, left: x, top: row * rowH + pad });
      x += s * zoom + pad;
    }
    let y = row * rowH + pad;
    for (const s of sizes) {
      composites.push({ input: flat[s], left: x + 8, top: y });
      y += s + 8;
    }
    composites.push({ input: await png(templateSvg(18)), left: x + 96, top: row * rowH + pad });
    composites.push({
      input: await png(templateSvg(36)),
      left: x + 96,
      top: row * rowH + pad + 28,
    });
    composites.push({ input: mac[128], left: x + 60, top: row * rowH + pad + 80 });
  }
  const sheet = await sharp({
    create: { width, height: rowH * 2, channels: 4, background: "#00000000" },
  })
    .composite(composites)
    .png()
    .toBuffer();
  out(join(brandDir, "preview-small-sizes.png"), sheet);
}

console.log(`brand: wrote ${written.length} files\n  ${written.join("\n  ")}`);
