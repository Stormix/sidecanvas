import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/*/src/tests/**/*.spec.ts",
      "apps/hosted/test/**/*.spec.ts",
      "apps/cli/test/**/*.spec.ts",
    ],
    environment: "node",
  },
});
