import { fileURLToPath } from "node:url";
import { sandboxFrameScript } from "@estoc/sandbox-frame/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [sandboxFrameScript(fileURLToPath(new URL("./src/frame.ts", import.meta.url)))],
  test: {
    include: ["test/**/*.test.ts"],
  },
});
