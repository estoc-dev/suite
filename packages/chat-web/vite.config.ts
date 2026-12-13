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
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          environment: "happy-dom",
          include: ["test/integration/*.test.{ts,tsx}"],
          testTimeout: 30_000,
          // why: what a page shows next waits on a service in another process, which a busy machine takes more
          // than the second of the default for.
          expect: { poll: { timeout: 10_000 } },
        },
      },
      {
        test: {
          name: "integration in chromium",
          include: ["test/integration/browser/*.test.ts"],
          testTimeout: 180_000,
          hookTimeout: 60_000,
          // why: a start is five actions and the readings of the lists as the store grows, all in one worker,
          // which took 6 seconds on an idle machine and 19 while the other tests of the workspace ran.
          expect: { poll: { timeout: 60_000 } },
        },
      },
    ],
  },
}));
