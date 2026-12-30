import { configDefaults, defineConfig } from "vitest/config";

// The golden tests (about 25 minutes) and the assembling-feature tests (about 4 minutes, and they
// need a mitool with the assembling feature) are on demand: `pnpm test:golden` and `pnpm test:e2e`.
export default defineConfig({
  test: {
    watch: false,
    testTimeout: 30000,
    exclude: [
      ...configDefaults.exclude,
      "src/golden.test.ts",
      "src/assembling-feature.test.ts",
      "src/parent-check.test.ts",
    ],
  },
});
