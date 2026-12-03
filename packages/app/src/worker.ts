import { FunctionTable, SqliteBackend, Store } from "@estoc/store";
import { type OriginFiles, wasmDatabases } from "@estoc/store/wasm";
import type { App } from "./app.ts";
import { type Channel, portChannel } from "./channel.ts";
import { Runtime, refuseCalls } from "./runtime.ts";

async function openRuntime(app: App, files: OriginFiles): Promise<Runtime> {
  const store = new Store(new SqliteBackend(await wasmDatabases(files)), new FunctionTable(app.functions));
  return new Runtime(store, app);
}

/**
 * - must: call this in a dedicated worker; elsewhere the files are not opened.
 * - must: call this as the worker starts and before it awaits anything, so the listener is in place for
 *   a port that a page sends as soon as the worker is made.
 * - must: `opfs-sahpool` gives the files of a directory to one worker at a time, so with it give each app
 *   whose pages are open at once a directory of its own.
 * - must: the files are of the origin and are not encrypted, so any page of the origin reads the
 *   Secrets in them: give the pages that start this worker an origin to themselves.
 * - must: what the lists read of the store is kept from one load of a page to the next, so when the
 *   app comes to give other rows of the same blobs, give the kept outcomes a name that names no file yet.
 */
export function serveInWorker(app: App, files: OriginFiles): void {
  const serve = openRuntime(app, files).then(
    (runtime) => (channel: Channel) => runtime.serve(channel),
    (error: unknown) => (channel: Channel) => refuseCalls(channel, error),
  );
  addEventListener("message", async ({ data }) => (await serve)(portChannel(data as MessagePort)));
}
