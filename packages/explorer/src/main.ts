import { Runtime } from "@estoc/app";
import { FunctionTable } from "@estoc/query";
import { RecordStore } from "@estoc/record";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { explorerApp } from "./app.ts";
import { serve } from "./node.ts";

const [database, pages, port = "0", ...rest] = process.argv.slice(2);
if (database === undefined || pages === undefined || rest.length > 0) {
  console.error("Usage: main.ts <database> <folder of the pages> [port]");
  process.exitCode = 1;
} else {
  // must: the tables that the lists read are kept from one run to the next, and say nothing of which blobs
  // or which code filled them. Whoever runs this deletes the file of the tables while nothing has it open
  // when another database, or an earlier copy of this one, is put at its path, and when the packages come
  // to give other rows of the same blobs.
  const queryable = new TableQueryable(
    new RecordStore(new Store(new BlobsBackend(nodeDatabase(database)))),
    nodeDatabase(`${database}-tables`),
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
