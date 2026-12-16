import { defineConfig } from "vitest/config";
import { localTestLimits } from "../../scripts/local-test-limits.ts";

export default defineConfig({
  test: {
    exclude: ["dist/**", "node_modules/**"],
    ...localTestLimits,
  },
});
