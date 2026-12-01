import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

// The port that main.ts of @estoc/explorer is started with while the pages are served from here.
const runtimeOrigin = "http://127.0.0.1:4750";
const port = 4751;

// SQLite reaches the files of the origin through memory that it shares with another worker, which a
// browser gives only to a page that is served with these.
const isolation = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

export default defineConfig({
  plugins: [solid()],
  build: {
    rolldownOptions: { input: ["index.html", "socket.html"] },
  },
  preview: { headers: isolation },
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    headers: isolation,
    proxy: {
      "/channel": {
        target: runtimeOrigin,
        ws: true,
        // The runtime takes a WebSocket from a page of its own origin alone, and a page served from
        // here is of this origin. A page of any other site is left for the runtime to refuse, as it
        // would without this server between them.
        configure: (proxy) =>
          proxy.on("proxyReqWs", (outgoing, incoming) => {
            if (incoming.headers.origin === `http://127.0.0.1:${port}`) outgoing.setHeader("origin", runtimeOrigin);
          }),
      },
    },
  },
  test: {
    projects: [
      { extends: true, test: { name: "happy-dom", environment: "happy-dom", include: ["test/*.test.{ts,tsx}"] } },
      {
        test: {
          name: "chromium",
          include: ["test/browser/*.test.ts"],
          testTimeout: 60_000,
          hookTimeout: 60_000,
          // A page that waits for a file that another page holds answers some seconds later.
          expect: { poll: { timeout: 20_000 } },
        },
      },
    ],
  },
});
