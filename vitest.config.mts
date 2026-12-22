import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    globalSetup: "./tests/global-setup.ts",
    setupFiles: "./tests/use-test-db.ts",
    fileParallelism: false, // the files share one database
    testTimeout: 30_000,
  },
});
