import { fileURLToPath } from "node:url";
import { sandboxFrameScript } from "@estoc/sandbox-frame/vite";

export const inspectorFrameScript = () => sandboxFrameScript(fileURLToPath(new URL("./frame.ts", import.meta.url)));
