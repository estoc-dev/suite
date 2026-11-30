import { httpTransport } from "@estoc/mailbox/http";
import { SqliteBackend, Store } from "@estoc/store";
import { serve } from "./node.ts";
import { Runtime } from "./runtime.ts";
import { suiteActions } from "./suite-actions.ts";
import { suiteLists } from "./suite-lists.ts";

const [database, keptOutcomes, pages, port = "0", ...rest] = process.argv.slice(2);
if (database === undefined || keptOutcomes === undefined || pages === undefined || rest.length > 0) {
  console.error("Usage: main.ts <database> <file of the kept outcomes> <folder of the pages> [port]");
  process.exitCode = 1;
} else {
  // What the lists read of the store is kept in the second file from one run to the next. It is
  // deleted, while nothing has it open, when the packages come to give other rows of the same blobs.
  const store = new Store(
    new SqliteBackend({ blobsFile: { path: database }, keptOutcomesFile: { path: keptOutcomes } }),
  );
  const runtime = new Runtime(store, suiteLists, suiteActions({ transports: [httpTransport] }));
  const server = await serve(runtime, pages, Number(port));
  // The database is left open: an action that is still being performed writes to it after the
  // server has closed, and the process ends once none is.
  const stop = () => server.close();
  process.once("SIGTERM", stop).once("SIGINT", stop);
  // Whoever waits for this line can open the page from then on.
  console.log(`${database} is shown at ${server.origin}`);
}
