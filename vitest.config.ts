import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/server/test/**/*.test.ts",
      "packages/harness/test/**/*.test.ts",
    ],
    environment: "node",
    // HelixDB's native binding is slow on Windows (~3s/test); the 5s default
    // made the memory/worker suites flaky. 20s keeps slow disk tests stable
    // while still failing a truly hung test fast.
    testTimeout: 20000,
  },
});
