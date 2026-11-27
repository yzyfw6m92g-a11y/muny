#!/usr/bin/env node
// Helpers for the release workflow (.github/workflows/release.yml).
//
//   node scripts/release-tools.mjs check-tag v1.0.0
//       fail unless the tag is "v" + the version in app.config.json
//   node scripts/release-tools.mjs collect macos|windows <dir>
//       copy what the build produced into <dir> under the names people will download
//   node scripts/release-tools.mjs finish <dir> v1.0.0
//       write latest.json (read by the in-app updater), SHA256SUMS.txt and the release notes

import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const app = JSON.parse(readFileSync(join(root, "app.config.json"), "utf8"));
const [command, ...rest] = process.argv.slice(2);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

/** The one file in `dir` whose name ends with `suffix`. */
function only(dir, suffix) {
  const hits = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(suffix)) : [];
  if (hits.length !== 1)
    fail(`Expected one *${suffix} in ${dir}, found ${hits.length}: ${hits.join(", ")}`);
  return join(dir, hits[0]);
}

// Names without a version, so that links to "the latest release" never change.
const names = () => ({
  dmg: `${app.name}_macOS_universal.dmg`,
  macUpdate: `${app.name}_macOS_universal.app.tar.gz`,
  exe: `${app.name}_Windows_x64-setup.exe`,
});

if (command === "check-tag") {
  const tag = rest[0];
  if (tag !== `v${app.version}`)
    fail(
      `Tag ${tag} does not match version ${app.version} in app.config.json (expected v${app.version}).`,
    );
  console.log(`Tag ${tag} matches app.config.json.`);
} else if (command === "collect") {
  const [platform, out] = rest;
  mkdirSync(out, { recursive: true });
  const target = join(root, "apps/desktop/src-tauri/target");
  const n = names();
  const copy = (from, name) => {
    copyFileSync(from, join(out, name));
    console.log(`${name}  ←  ${from.replace(root, "")}`);
  };
  if (platform === "macos") {
    const bundle = join(target, "universal-apple-darwin/release/bundle");
    copy(only(join(bundle, "dmg"), ".dmg"), n.dmg);
    copy(only(join(bundle, "macos"), ".app.tar.gz"), n.macUpdate);
    copy(only(join(bundle, "macos"), ".app.tar.gz.sig"), `${n.macUpdate}.sig`);
  } else if (platform === "windows") {
    const bundle = join(target, "release/bundle/nsis");
    copy(only(bundle, "-setup.exe"), n.exe);
    copy(only(bundle, "-setup.exe.sig"), `${n.exe}.sig`);
  } else fail(`Unknown platform: ${platform}`);
} else if (command === "finish") {
  const [dir, tag] = rest;
  const version = tag.replace(/^v/, "");
  const n = names();
  const base = `https://github.com/${app.githubOwner}/${app.repo}/releases/download/${tag}`;
  for (const name of [n.dmg, n.macUpdate, `${n.macUpdate}.sig`, n.exe, `${n.exe}.sig`])
    if (!existsSync(join(dir, name))) fail(`Missing ${name} in ${dir}`);

  // What changed, from CHANGELOG.md.
  const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");
  const section = new RegExp(
    `^## \\[?${version.replace(/\./g, "\\.")}\\]?[^\\n]*\\n([\\s\\S]*?)(?=^## )`,
    "m",
  ).exec(`${changelog}\n## end`);
  if (!section) fail(`CHANGELOG.md has no section for ${version}`);
  const changes = section[1].trim();

  // The in-app updater reads this. One universal macOS build serves both kinds of Mac.
  const signature = (name) => readFileSync(join(dir, `${name}.sig`), "utf8").trim();
  const mac = { signature: signature(n.macUpdate), url: `${base}/${n.macUpdate}` };
  const latest = {
    version,
    notes: changes,
    pub_date: new Date().toISOString(),
    platforms: {
      "darwin-aarch64": mac,
      "darwin-x86_64": mac,
      "windows-x86_64": { signature: signature(n.exe), url: `${base}/${n.exe}` },
    },
  };
  writeFileSync(join(dir, "latest.json"), `${JSON.stringify(latest, null, 2)}\n`);

  const sums = [n.dmg, n.exe, n.macUpdate, "latest.json"]
    .map(
      (name) =>
        `${createHash("sha256")
          .update(readFileSync(join(dir, name)))
          .digest("hex")}  ${name}`,
    )
    .join("\n");
  writeFileSync(join(dir, "SHA256SUMS.txt"), `${sums}\n`);

  const firstLaunch = readFileSync(join(root, "docs/FIRST_LAUNCH.md"), "utf8")
    .replace(/^# .*\n+/, "")
    .trim();
  const notes = `## Download

| Your computer | File |
| --- | --- |
| Mac (Apple silicon or Intel, macOS 11 or later) | [${n.dmg}](${base}/${n.dmg}) |
| Windows 10 or 11 (64-bit) | [${n.exe}](${base}/${n.exe}) |

Already have ${app.name}? It updates itself; you do not need to download anything.

## What's new

${changes}

## First launch

${firstLaunch}

## Checking the download

\`SHA256SUMS.txt\` lists the SHA-256 of each file. On a Mac: \`shasum -a 256 ${n.dmg}\`.
On Windows: \`Get-FileHash ${n.exe}\`.
`;
  writeFileSync(join(dir, ".notes.md"), notes);
  writeFileSync(join(dir, ".title"), `${app.name} ${version}`);
  console.log(`latest.json, SHA256SUMS.txt and the notes for ${app.name} ${version} are in ${dir}`);
} else
  fail("usage: release-tools.mjs check-tag <tag> | collect <platform> <dir> | finish <dir> <tag>");
