import { defineConfig } from "vitest/config";

export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    include: ["src/**/*.test.tsx"],
    restoreMocks: true,
    silent: "passed-only",
    setupFiles: ["src/test/msw-lifecycle.ts"],
  },
});
