#!/usr/bin/env node
// PDF export embeds the app's own fonts, and the PDF library needs them as TrueType files.
// The font packages ship WOFF2 only, so this unpacks the three faces the export uses.
// Run after updating the font packages; the output is committed.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { decompress } = require("wawoff2");
const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "apps/desktop/src/assets/pdf");
mkdirSync(out, { recursive: true });

const packageDir = (name) => dirname(require.resolve(`${name}/package.json`));
const faces = [
  [join(packageDir("inter-ui"), "web/Inter-Regular.woff2"), "Inter-Regular.ttf"],
  [join(packageDir("inter-ui"), "web/Inter-SemiBold.woff2"), "Inter-SemiBold.ttf"],
  [
    join(packageDir("jetbrains-mono"), "fonts/webfonts/JetBrainsMonoNL-Regular.woff2"),
    "JetBrainsMonoNL-Regular.ttf",
  ],
];
for (const [from, name] of faces) {
  const ttf = Buffer.from(await decompress(readFileSync(from)));
  writeFileSync(join(out, name), ttf);
  console.log(`${name}  ${(ttf.length / 1024).toFixed(0)} KB`);
}
