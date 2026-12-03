import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

// why: SQLite reaches the files of the origin through memory that it shares with another worker, which a
// browser gives only to a page that is served with these.
const isolation = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

export default defineConfig({
  plugins: [solid()],
  preview: { headers: isolation },
  server: { host: "127.0.0.1", port: 4752, strictPort: true, headers: isolation },
  test: {
    projects: [
      { extends: true, test: { name: "happy-dom", environment: "happy-dom", include: ["test/*.test.{ts,tsx}"] } },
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
