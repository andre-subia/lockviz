import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      // Tests read core from source, not from dist. Otherwise a stale build
      // silently decides whether the suite passes, and test order in CI starts
      // to matter.
      "@lockviz/core": fileURLToPath(
        new URL("./packages/core/src/index.ts", import.meta.url),
      ),
    },
  },
  test: {
    include: ["packages/**/*.test.ts", "apps/**/*.test.{ts,tsx}"],
    environmentMatchGlobs: [["apps/**", "jsdom"]],
  },
});
