import { CollectionQueryable, FunctionTable } from "@estoc/collection";
import { BlobsBackend } from "@estoc/store";
import { type OriginDirectory, openOriginDirectory } from "@estoc/store/wasm";
import type { App } from "./app.ts";
import { Runtime } from "./runtime.ts";
import { serveRuntimeChannels } from "./worker-channels.ts";

export interface AppFiles {
  readonly directory: OriginDirectory;
  readonly blobsName: string;
  readonly keptOutcomesName: string;
}

async function openRuntime(app: App, { directory, blobsName, keptOutcomesName }: AppFiles): Promise<Runtime> {
  const functions = new FunctionTable(app.functions);
  const queryable = await openOriginDirectory(directory, async (databases) => {
    const [blobs, keptOutcomes] = [
      await databases.databaseNamed(blobsName),
      await databases.databaseNamed(keptOutcomesName),
    ];
    return new CollectionQueryable(new BlobsBackend(blobs), functions, keptOutcomes);
  });
  const runtime = new Runtime(queryable, app);
  // why: a page ends the triggers by terminating the worker, so nothing here aborts their signal.
  void runtime.runTriggers(new AbortController().signal);
  return runtime;
}

/**
 * - must: call this in a dedicated worker; elsewhere the files are not opened.
 * - must: call this as the worker starts and before it awaits anything, so the listener is in place for
 *   a channel that a page opens as soon as the worker is made.
 * - must: `opfs-sahpool` gives the files of a directory to one worker at a time, so with it give each app
 *   whose pages are open at once a directory of its own.
 * - must: the files are of the origin and are not encrypted, so any page of the origin reads the
 *   Secrets in them: give the pages that start this worker an origin to themselves.
 * - must: what the lists read of the store is kept from one load of a page to the next, so when the
 *   app comes to give other rows of the same blobs, give the kept outcomes a name that names no file yet.
 */
export function serveInWorker(app: App, files: AppFiles): void {
  serveRuntimeChannels(self, openRuntime(app, files));
}
