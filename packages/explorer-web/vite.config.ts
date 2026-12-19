import { fileURLToPath } from "node:url";
import { sandboxFrameScript } from "@estoc/sandbox-frame/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const runtimeOrigin = "http://127.0.0.1:4750";
const port = 4751;

export default defineConfig({
  plugins: [react(), sandboxFrameScript(fileURLToPath(new URL("./src/frame.ts", import.meta.url)))],
  build: {
    rolldownOptions: { input: ["index.html", "socket.html"] },
  },
  server: {
    host: "127.0.0.1",
    port,
    strictPort: true,
    proxy: {
      "/channel": {
        target: runtimeOrigin,
        ws: true,
        // why: the runtime takes a WebSocket from a page of its own origin alone, so a page served from
        // here is given that origin; a page of any other site is left for the runtime to refuse, as it
        // would be without this server between them.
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
          // why: a list is shown once the worker has loaded SQLite and opened the files of the origin, which a
          // busy machine takes more than the second of the default for.
          expect: { poll: { timeout: 20_000 } },
        },
      },
    ],
  },
});
