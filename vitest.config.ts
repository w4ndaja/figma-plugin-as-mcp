import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/server/test/**/*.test.ts",
      "packages/harness/test/**/*.test.ts",
    ],
    environment: "node",
  },
});
