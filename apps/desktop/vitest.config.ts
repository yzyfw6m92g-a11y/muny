import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Unit tests only; the Playwright specs under tests/visual run with `npm run test:visual`.
    include: ["tests/*.test.ts"],
  },
});
