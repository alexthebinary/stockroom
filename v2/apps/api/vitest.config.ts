import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    setupFiles: ["../../scripts/api-test-worker.mjs"],
    // Each worker has a database and connection pool on the shared dev server.
    maxWorkers: Math.min(10, availableParallelism()),
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
