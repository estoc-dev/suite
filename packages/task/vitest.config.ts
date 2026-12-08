import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "node", include: ["test/*.test.ts"], provide: { sqlite: "node" } } },
      { test: { name: "wasm", include: ["test/*.test.ts"], provide: { sqlite: "wasm" } } },
    ],
  },
});
