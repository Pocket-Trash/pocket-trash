import path from "node:path";
import { fileURLToPath } from "node:url";
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig, mergeConfig } from "vitest/config";
import { localTestLimits } from "../../scripts/local-test-limits.ts";
import viteConfig from "./.storybook/vite.config.ts";

/** Absolute directory containing the web package configuration. */
const dirname = path.dirname(fileURLToPath(import.meta.url));

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      ...localTestLimits,
      projects: [
        {
          extends: true,
          test: {
            include: ["e2e/**/*.test.ts", "src/**/*.test.{ts,tsx}"],
            name: "unit",
          },
        },
        {
          extends: true,
          plugins: [
            storybookTest({ configDir: path.join(dirname, ".storybook") }),
          ],
          test: {
            browser: {
              enabled: true,
              headless: true,
              instances: [{ browser: "chromium" }],
              provider: playwright({}),
            },
            name: "storybook",
          },
        },
      ],
    },
  }),
);
