import { defineConfig } from "vitest/config";

// why: those under test/node are of files, which SQLite built to WASM does not reach in Node.
export default defineConfig({
  test: {
    projects: [
      { test: { name: "node", include: ["test/*.test.ts", "test/node/*.test.ts"], provide: { sqlite: "node" } } },
      { test: { name: "wasm", include: ["test/*.test.ts", "test/wasm/*.test.ts"], provide: { sqlite: "wasm" } } },
      {
        test: {
          name: "chromium",
          include: ["test/browser/*.test.ts"],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
