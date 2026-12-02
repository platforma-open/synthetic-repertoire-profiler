import { configDefaults, defineConfig } from "vitest/config";

// The golden tests take about 25 minutes, so CI and `pnpm test` skip them; run them with
// `pnpm test:golden` (vitest.golden.config.mts).
export default defineConfig({
  test: {
    watch: false,
    testTimeout: 30000,
    exclude: [...configDefaults.exclude, "src/golden.test.ts"],
  },
});
