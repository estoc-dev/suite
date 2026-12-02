import { FunctionTable, SqliteBackend, Store } from "@estoc/store";
import { type OriginFiles, wasmDatabases } from "@estoc/store/wasm";
import type { App } from "./app.ts";
import { portChannel } from "./channel.ts";
import { Runtime } from "./runtime.ts";

async function openRuntime(app: App, files: OriginFiles): Promise<Runtime> {
  const store = new Store(new SqliteBackend(await wasmDatabases(files)), new FunctionTable(app.functions));
  return new Runtime(store, app);
}

/**
 * - must: call this in a dedicated worker of a page that is cross-origin isolated; elsewhere the files
 *   are not opened, and each port that a page sends is closed.
 * - must: call this as the worker starts and before it awaits anything, so the listener is in place for
 *   a port that a page sends as soon as the worker is made.
 * - must: the files are of the origin and are not encrypted, so any page of the origin reads the
 *   Secrets in them: give the pages that start this worker an origin to themselves.
 * - must: what the lists read of the store is kept from one load of a page to the next, so when the
 *   app comes to give other rows of the same blobs, give the kept outcomes a path that names no file yet.
 */
export function serveInWorker(app: App, files: OriginFiles): void {
  const runtime = openRuntime(app, files);
  addEventListener("message", async ({ data }) => {
    const channel = portChannel(data as MessagePort);
    try {
      (await runtime).serve(channel);
    } catch (error) {
      channel.close();
      throw error;
    }
  });
}
