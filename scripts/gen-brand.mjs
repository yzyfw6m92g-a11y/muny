#!/usr/bin/env node
// Derives every icon from the SVG master (brand/logo.svg).
//
// The mark is two bars on a tile, so instead of scaling one bitmap down (which blurs the bars
// at small sizes) each size is redrawn with its geometry snapped to whole pixels.
//
//   node scripts/gen-brand.mjs
//
// Outputs: Tauri bundle icons (.icns built on Apple's icon grid, .ico with 16–256 px layers,
// PNGs), the monochrome menu-bar template, the Windows tray icon, the web favicon, the
// installer artwork (disk-image background, Windows installer header and sidebar), the README
// banner, and a brand/preview sheet for eyeballing the small sizes.

import fontkit from "@pdf-lib/fontkit";
import sharp from "sharp";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const iconsDir = join(root, "apps/desktop/src-tauri/icons");
const installerDir = join(root, "apps/desktop/src-tauri/installer");
const app = JSON.parse(readFileSync(join(root, "app.config.json"), "utf8"));
const publicDir = join(root, "apps/desktop/public");
const brandDir = join(root, "brand");
for (const dir of [iconsDir, publicDir, installerDir]) mkdirSync(dir, { recursive: true });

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

// ── installer artwork and the README banner ────────────────────────────────────────────────
// Words are drawn as outlines from the app's own typeface, so the artwork never depends on
// which fonts the machine that builds it happens to have.
const fontsDir = join(root, "apps/desktop/src/assets/pdf");
const faces = {
  semibold: fontkit.create(readFileSync(join(fontsDir, "Inter-SemiBold.ttf"))),
  regular: fontkit.create(readFileSync(join(fontsDir, "Inter-Regular.ttf"))),
  mono: fontkit.create(readFileSync(join(fontsDir, "JetBrainsMonoNL-Regular.ttf"))),
};
/** `text` as SVG paths, with its baseline at `y`. `anchor` is start, middle or end. */
function words(text, { face = "regular", size, x, y, fill, anchor = "start", tracking = 0 }) {
  const font = faces[face];
  const scale = size / font.unitsPerEm;
  const run = font.layout(text);
  const width = run.advanceWidth * scale + tracking * (text.length - 1);
  let pen = anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x;
  let d = "";
  run.glyphs.forEach((glyph, i) => {
    d += glyph.path.scale(scale, -scale).translate(pen, y).toSVG();
    pen += run.positions[i].xAdvance * scale + tracking;
  });
  return `<path d="${d}" fill="${fill}"/>`;
}
/** The mark at any size and place, as SVG. */
function mark(x, y, size) {
  const g = geometry(size);
  return `<g transform="translate(${x} ${y})">
  <rect width="${size}" height="${size}" rx="${g.radius}" fill="${brand.tileColor}"/>
  <rect x="${g.x}" y="${g.y1}" width="${g.barW}" height="${g.barH}" rx="${g.barR}" fill="${brand.barColor}"/>
  <rect x="${g.x}" y="${g.y2}" width="${g.barW}" height="${g.barH}" rx="${g.barR}" fill="${brand.barColor}"/>
</g>`;
}
const svg = (width, height, body, scale = 1) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="0 0 ${width} ${height}">${body}</svg>`;

/** 24-bit BMP, which is what the Windows installer wants. */
async function bmp(svgText) {
  const { data, info } = await sharp(Buffer.from(svgText))
    .flatten({ background: "#ffffff" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const stride = Math.ceil((width * 3) / 4) * 4;
  const pixels = Buffer.alloc(stride * height);
  for (let row = 0; row < height; row++) {
    // Rows are stored bottom-up, pixels as blue-green-red.
    const target = (height - 1 - row) * stride;
    for (let col = 0; col < width; col++) {
      const from = (row * width + col) * 3;
      pixels[target + col * 3] = data[from + 2];
      pixels[target + col * 3 + 1] = data[from + 1];
      pixels[target + col * 3 + 2] = data[from];
    }
  }
  const head = Buffer.alloc(54);
  head.write("BM", 0, "ascii");
  head.writeUInt32LE(54 + pixels.length, 2);
  head.writeUInt32LE(54, 10);
  head.writeUInt32LE(40, 14);
  head.writeInt32LE(width, 18);
  head.writeInt32LE(height, 22);
  head.writeUInt16LE(1, 26);
  head.writeUInt16LE(24, 28);
  head.writeUInt32LE(pixels.length, 34);
  head.writeInt32LE(2835, 38);
  head.writeInt32LE(2835, 42);
  return Buffer.concat([head, pixels]);
}

const INK = "#16161B";
const MUTED = "#6B6B78";
const PAPER = "#FBFBFC";
const NIGHT = "#111113";

// macOS disk image: the app on the left, Applications on the right, one arrow between them.
// The window is 660 × 400 points; Finder draws the two icons and their labels on top.
{
  const w = 660;
  const h = 400;
  const body = `<rect width="${w}" height="${h}" fill="${PAPER}"/>
  <path d="M 282 172 H 368" stroke="${brand.tileColor}" stroke-width="5" stroke-linecap="round" fill="none"/>
  <path d="M 352 154 L 372 172 L 352 190" stroke="${brand.tileColor}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  ${words(`Drag ${app.name} into Applications`, { face: "semibold", size: 15, x: w / 2, y: 318, fill: INK, anchor: "middle" })}
  ${words("Then open it from Spotlight or the Applications folder", { size: 12, x: w / 2, y: 340, fill: MUTED, anchor: "middle" })}`;
  const one = await png(svg(w, h, body));
  const two = await png(svg(w, h, body, 2));
  out(join(installerDir, "dmg-background.png"), one);
  out(join(installerDir, "dmg-background@2x.png"), two);
  if (process.platform === "darwin") {
    // One file holding both resolutions, so the window is sharp on every display.
    execFileSync("tiffutil", [
      "-cathidpicheck",
      join(installerDir, "dmg-background.png"),
      join(installerDir, "dmg-background@2x.png"),
      "-out",
      join(installerDir, "dmg-background.tiff"),
    ]);
    written.push("apps/desktop/src-tauri/installer/dmg-background.tiff");
  }
}

// Windows installer: a header strip (150 × 57) and a sidebar for the first and last pages
// (164 × 314).
{
  const header = `<rect width="150" height="57" fill="#FFFFFF"/>${mark(104, 12, 32)}`;
  out(join(installerDir, "nsis-header.bmp"), await bmp(svg(150, 57, header)));
  const sidebar = `<rect width="164" height="314" fill="${brand.tileColor}"/>
  <rect x="50" y="96" width="64" height="16" rx="8" fill="#FFFFFF"/>
  <rect x="50" y="128" width="64" height="16" rx="8" fill="#FFFFFF"/>
  ${words(app.name, { face: "semibold", size: 26, x: 82, y: 196, fill: "#FFFFFF", anchor: "middle" })}
  ${words("Type math on the left,", { size: 10.5, x: 82, y: 222, fill: "#E4DFFF", anchor: "middle" })}
  ${words("answers on the right.", { size: 10.5, x: 82, y: 237, fill: "#E4DFFF", anchor: "middle" })}`;
  out(join(installerDir, "nsis-sidebar.bmp"), await bmp(svg(164, 314, sidebar)));
}

// README banner: the mark, the name, what it does, and a taste of a sheet.
{
  const w = 1280;
  const h = 400;
  const rows = [
    ["hotel = 135 EUR * 4", "€540.00"],
    ["$80 - 15%", "$68.00"],
    ["10 AAPL + 5 MSFT in EUR", "€5,471.93"],
    ["solve x^2 - 5x + 6 = 0", "x = 2, x = 3"],
  ];
  const left = 760;
  const right = 1200;
  const sheet = rows
    .map(([line, result], i) => {
      const y = 148 + i * 44;
      return (
        words(line, { face: "mono", size: 19, x: left, y, fill: "#D9D9E0" }) +
        words(result, { face: "mono", size: 19, x: right, y, fill: "#A99CFF", anchor: "end" })
      );
    })
    .join("");
  const body = `<rect width="${w}" height="${h}" rx="24" fill="${NIGHT}"/>
  ${mark(80, 96, 96)}
  ${words(app.name, { face: "semibold", size: 72, x: 204, y: 170, fill: "#F4F4F6", tracking: -1.5 })}
  ${words("Type math on the left,", { size: 26, x: 80, y: 262, fill: "#B4B4BF" })}
  ${words("get answers on the right.", { size: 26, x: 80, y: 298, fill: "#B4B4BF" })}
  <rect x="712" y="72" width="1" height="256" fill="#2A2A31"/>
  ${sheet}`;
  out(join(brandDir, "banner.png"), await png(svg(w, h, body, 2)));
  out(join(brandDir, "banner.svg"), Buffer.from(svg(w, h, body)));
}

console.log(`brand: wrote ${written.length} files\n  ${written.join("\n  ")}`);
