import { Runtime } from "@estoc/app";
import { BlobsBackend, CollectionQueryable, FunctionTable, OutcomesBackend } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { explorerApp } from "./app.ts";
import { serve } from "./node.ts";

const [database, pages, port = "0", ...rest] = process.argv.slice(2);
if (database === undefined || pages === undefined || rest.length > 0) {
  console.error("Usage: main.ts <database> <folder of the pages> [port]");
  process.exitCode = 1;
} else {
  // must: what the lists read of the store is kept from one run to the next, so when the packages come
  // to give other rows of the same blobs, whoever runs this deletes the file of the kept outcomes while
  // nothing has it open.
  const queryable = new CollectionQueryable(
    new OutcomesBackend(
      new BlobsBackend(
        nodeDatabases({ blobsFile: { path: database }, keptOutcomesFile: { path: `${database}-outcomes` } }),
      ),
    ),
    new FunctionTable(explorerApp.functions),
  );
  const runtime = new Runtime(queryable, explorerApp);
  const server = await serve(runtime, pages, Number(port));
  const triggersEnd = new AbortController();
  void runtime.runTriggers(triggersEnd.signal);
  const stop = () => {
    triggersEnd.abort();
    return server.close();
  };
  process.once("SIGTERM", stop).once("SIGINT", stop);
  console.log(`${database} is shown at ${server.origin}`);
}
