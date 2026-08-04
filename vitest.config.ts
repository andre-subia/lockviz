import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Tests read core from source, not from dist. Otherwise a stale build silently
// decides whether the suite passes, and test order in CI starts to matter.
const alias = {
  "@lockviz/core": fileURLToPath(
    new URL("./packages/core/src/index.ts", import.meta.url),
  ),
};

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "core",
          // Core runs in a worker and in Node; there is no DOM to give it, and
          // handing it one would let a DOM dependency slip in unnoticed.
          environment: "node",
          include: ["packages/**/*.test.ts"],
        },
      },
      {
        resolve: { alias },
        test: {
          name: "web",
          environment: "jsdom",
          include: ["apps/**/*.test.{ts,tsx}"],
          setupFiles: ["./apps/web/src/testing/setup.ts"],
        },
      },
    ],
  },
});
