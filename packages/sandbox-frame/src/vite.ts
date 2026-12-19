import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";

const frameScriptModule = fileURLToPath(new URL("./frame-script.ts", import.meta.url));

async function bundleModule(path: string): Promise<string> {
  const built = await build({
    configFile: false,
    logLevel: "error",
    build: { write: false, rolldownOptions: { input: path } },
  });
  if (Array.isArray(built) || !("output" in built)) throw new Error(`the build of ${path} gave no single output`);
  return built.output[0].code;
}

export function sandboxFrameScript(frameModulePath: string): Plugin {
  return {
    name: "estoc-sandbox-frame-script",
    async load(id) {
      if (id !== frameScriptModule) return undefined;
      return `export const frameScript = ${JSON.stringify(await bundleModule(frameModulePath))};`;
    },
  };
}
