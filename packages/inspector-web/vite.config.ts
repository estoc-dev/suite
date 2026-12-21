import { inspectorFrameScript } from "@estoc/inspector/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), inspectorFrameScript()],
  test: {
    include: ["test/**/*.test.{ts,tsx}"],
  },
});
