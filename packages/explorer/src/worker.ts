import { httpTransport } from "@estoc/mailbox/http";
import { SqliteBackend, Store } from "@estoc/store";
import { wasmDatabases } from "@estoc/store/wasm";
import { portChannel } from "./channel.ts";
import { Runtime } from "./runtime.ts";
import { suiteActions } from "./suite-actions.ts";
import { suiteFunctions } from "./suite-functions.ts";
import { suiteLists } from "./suite-lists.ts";

/**
 * - The files are of the origin and are not encrypted, so any page of the origin reads the Secrets
 *   in them: the pages that start this worker have an origin to themselves.
 * - What the lists read of the store is kept from one load of a page to the next. When the packages
 *   come to give other rows of the same blobs, the kept outcomes are given a path that names no
 *   file yet.
 */
async function openRuntime(): Promise<Runtime> {
  const databases = await wasmDatabases({ blobsPath: "/store/blobs", keptOutcomesPath: "/store/kept-outcomes" });
  return new Runtime(
    new Store(new SqliteBackend(databases), suiteFunctions),
    suiteLists,
    suiteActions({ transports: [httpTransport] }),
  );
}

const runtime = openRuntime();

// A page sends a port for each channel it wants. The listener is in place before anything is
// awaited, so a port sent as soon as the worker is made is not lost.
addEventListener("message", async ({ data }) => {
  const channel = portChannel(data as MessagePort);
  try {
    (await runtime).serve(channel);
  } catch (error) {
    channel.close();
    throw error;
  }
});
