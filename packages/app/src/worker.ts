import { FunctionTable } from "@estoc/query";
import { RecordStore } from "@estoc/record";
import { BlobsBackend, Store } from "@estoc/store";
import { openOriginDirectory } from "@estoc/store/wasm";
import { TableQueryable } from "@estoc/table-queryable";
import type { App } from "./app.ts";
import { Runtime } from "./runtime.ts";
import { serveRuntimeChannels } from "./worker-channels.ts";

export interface AppFiles {
  readonly directory: string;
  readonly blobsName: string;
  readonly tablesName: string;
}

async function openRuntime(app: App, { directory, blobsName, tablesName }: AppFiles): Promise<Runtime> {
  const functions = new FunctionTable(app.functions);
  const queryable = await openOriginDirectory(
    directory,
    [blobsName, tablesName],
    ([blobs, tables]) => new TableQueryable(new RecordStore(new Store(new BlobsBackend(blobs))), tables, functions),
  );
  const runtime = new Runtime(queryable, app);
  // why: a page ends the triggers by terminating the worker, so nothing here aborts their signal.
  void runtime.runTriggers(new AbortController().signal);
  return runtime;
}

/**
 * - must: call this in a dedicated worker; elsewhere the files are not opened.
 * - must: call this as the worker starts and before it awaits anything, so the listener is in place for
 *   a channel that a page opens as soon as the worker is made.
 * - must: the files of a directory are given to one worker at a time, so give each app whose pages are
 *   open at once a directory of its own.
 * - must: the files are of the origin and are not encrypted, so any page of the origin reads the
 *   Secrets in them: give the pages that start this worker an origin to themselves.
 * - must: the tables that the lists read are kept from one load of a page to the next, and say nothing
 *   of which blobs or which code filled them. Give a `tablesName` with one `blobsName` only, and give the
 *   tables a name that names no file yet when the app comes to give other rows of the same blobs.
 */
export function serveInWorker(app: App, files: AppFiles): void {
  serveRuntimeChannels(self, openRuntime(app, files));
}
