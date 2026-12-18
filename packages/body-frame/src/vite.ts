import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";

const frameEntry = fileURLToPath(new URL("./frame.ts", import.meta.url));
const frameScriptModule = fileURLToPath(new URL("./frame-script.ts", import.meta.url));

async function bundleFrame(): Promise<string> {
  const built = await build({
    configFile: false,
    logLevel: "error",
    build: { write: false, rolldownOptions: { input: frameEntry } },
  });
  if (Array.isArray(built) || !("output" in built)) throw new Error("the build of the frame gave no single output");
  return built.output[0].code;
}

export function bodyFrameScript(): Plugin {
  return {
    name: "estoc-body-frame-script",
    async load(id) {
      if (id !== frameScriptModule) return undefined;
      return `export const frameScript = ${JSON.stringify(await bundleFrame())};`;
    },
  };
}
