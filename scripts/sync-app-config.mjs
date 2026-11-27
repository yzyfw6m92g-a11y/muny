#!/usr/bin/env node
// Keeps every file that needs the app's name, identifier or version in step with the single
// source of truth, `app.config.json`. Renaming the app is a one-line change there.
//
//   node scripts/sync-app-config.mjs           rewrite derived files
//   node scripts/sync-app-config.mjs --check   exit 1 if anything is out of date (used in CI)

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const check = process.argv.includes("--check");
const app = JSON.parse(readFileSync(`${root}app.config.json`, "utf8"));
const repoUrl = `https://github.com/${app.githubOwner}/${app.repo}`;

const dirty = [];

function update(path, transform) {
  const file = `${root}${path}`;
  const before = readFileSync(file, "utf8");
  const after = transform(before);
  if (after === before) return;
  dirty.push(path);
  if (!check) writeFileSync(file, after);
}

function jsonFile(path, mutate) {
  update(path, (text) => {
    const data = JSON.parse(text);
    mutate(data);
    return `${JSON.stringify(data, null, 2)}\n`;
  });
}

jsonFile("apps/desktop/src-tauri/tauri.conf.json", (conf) => {
  conf.productName = app.name;
  conf.mainBinaryName = app.slug;
  conf.version = app.version;
  conf.identifier = app.identifier;
  if (conf.plugins?.updater) {
    conf.plugins.updater.endpoints = [`${repoUrl}/releases/latest/download/latest.json`];
  }
  if (conf.bundle) {
    conf.bundle.shortDescription = app.tagline;
    conf.bundle.longDescription = app.tagline;
    conf.bundle.homepage = repoUrl;
    conf.bundle.publisher = `The ${app.name} contributors`;
    conf.bundle.copyright = `Copyright © 2026 The ${app.name} contributors`;
  }
});

for (const pkg of ["package.json", "apps/desktop/package.json", "packages/engine/package.json"]) {
  update(pkg, (text) =>
    pkg === "package.json"
      ? text
      : text.replace(/"version": "[^"]+"/, `"version": "${app.version}"`),
  );
}

update("apps/desktop/src-tauri/Cargo.toml", (text) =>
  text
    .replace(/^version = "[^"]+"/m, `version = "${app.version}"`)
    .replace(/^description = "[^"]*"/m, `description = "${app.tagline.replace(/"/g, '\\"')}"`)
    .replace(/^repository = "[^"]*"/m, `repository = "${repoUrl}"`),
);

for (const html of ["apps/desktop/index.html", "apps/desktop/quick.html"]) {
  update(html, (text) =>
    text.replace(/<title>[^<]*<\/title>/, (m) =>
      m.includes("quick entry")
        ? `<title>${app.name} quick entry</title>`
        : `<title>${app.name}</title>`,
    ),
  );
}

if (dirty.length === 0) {
  if (check) console.log("app config: in sync");
} else if (check) {
  console.error(`app config: out of date → ${dirty.join(", ")}\nRun: npm run sync`);
  process.exit(1);
} else {
  console.log(`app config: updated ${dirty.join(", ")}`);
}
