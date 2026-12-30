import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    watch: false,
    testTimeout: 30000,
    include: ["src/assembling-feature.test.ts", "src/parent-check.test.ts"],
  },
});
