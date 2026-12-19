import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";

const frameScriptModule = fileURLToPath(new URL("./frame-script.ts", import.meta.url));

async function bundleModule(path: string): Promise<string> {
  const built = await build({
    configFile: false,
    logLevel: "error",
    // why: a module that the entry imports only as it runs would be a script of its own, which a frame that
    // is given one script has no address for.
    build: { write: false, rolldownOptions: { input: path, output: { codeSplitting: false } } },
  });
  if (Array.isArray(built) || !("output" in built)) throw new Error(`the build of ${path} gave no single output`);
  const [script, ...others] = built.output;
  if (others.length > 0) throw new Error(`the build of ${path} gave more than one output file`);
  return script.code;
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
