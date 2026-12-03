import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [solid()],
  server: { host: "127.0.0.1", port: 4752, strictPort: true },
  test: {
    projects: [
      { extends: true, test: { name: "happy-dom", environment: "happy-dom", include: ["test/*.test.{ts,tsx}"] } },
      {
        test: {
          name: "chromium",
          include: ["test/browser/*.test.ts"],
          testTimeout: 60_000,
          hookTimeout: 60_000,
          // why: the first note is shown once the worker has loaded SQLite and opened the files of the origin,
          // which a busy machine takes more than the second of the default for.
          expect: { poll: { timeout: 20_000 } },
        },
      },
    ],
  },
});
