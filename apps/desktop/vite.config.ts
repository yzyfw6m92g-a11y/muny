import { defineConfig } from "vite";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const appConfig = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../app.config.json", import.meta.url)), "utf8"),
) as {
  name: string;
  slug: string;
  tagline: string;
  githubOwner: string;
  repo: string;
  version: string;
};

const require = createRequire(import.meta.url);
const packageDir = (name: string) => dirname(require.resolve(`${name}/package.json`));

// The Tauri CLI sets TAURI_ENV_* variables while it drives the dev server or a build.
const isTauri = Boolean(process.env.TAURI_ENV_PLATFORM);

export default defineConfig({
  clearScreen: false,
  resolve: {
    alias: {
      // Font files are referenced from CSS through these aliases.
      "@fonts/inter": packageDir("inter-ui"),
      "@fonts/mono": packageDir("jetbrains-mono"),
    },
  },
  define: {
    __APP_NAME__: JSON.stringify(appConfig.name),
    __APP_SLUG__: JSON.stringify(appConfig.slug),
    __APP_TAGLINE__: JSON.stringify(appConfig.tagline),
    __APP_VERSION__: JSON.stringify(appConfig.version),
    __APP_REPO_URL__: JSON.stringify(
      `https://github.com/${appConfig.githubOwner}/${appConfig.repo}`,
    ),
  },
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  preview: { port: 1421, strictPort: true },
  build: {
    target: isTauri && process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome105" : "safari14",
    sourcemap: Boolean(process.env.TAURI_ENV_DEBUG),
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        quick: fileURLToPath(new URL("./quick.html", import.meta.url)),
      },
    },
  },
});
