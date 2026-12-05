import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(({ command }) => ({
  plugins: [solid()],
  define: {
    MAILBOX_SERVICE_ORIGIN: JSON.stringify(command === "serve" ? "http://127.0.0.1:4755" : "https://mailbox.estoc.dev"),
  },
  server: { host: "127.0.0.1", port: 4754, strictPort: true },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "happy-dom",
          environment: "happy-dom",
          include: ["test/*.test.{ts,tsx}"],
          testTimeout: 30_000,
          // why: what a page shows next waits on a service in another process, which a busy machine takes more
          // than the second of the default for.
          expect: { poll: { timeout: 10_000 } },
        },
      },
      {
        test: {
          name: "chromium",
          include: ["test/browser/*.test.ts"],
          testTimeout: 60_000,
          hookTimeout: 60_000,
          // why: the page is shown once the worker has loaded SQLite and opened the files of the origin, which a
          // busy machine takes more than the second of the default for.
          expect: { poll: { timeout: 20_000 } },
        },
      },
    ],
  },
}));
