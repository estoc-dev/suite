import { Runtime } from "@estoc/app";
import { FunctionTable } from "@estoc/query";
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
  // must: the tables that the lists read are kept from one run to the next, and say nothing of which code
  // filled them. Whoever runs this deletes the file of the tables while nothing has it open when the packages
  // come to give other rows of the same blobs.
  // must: the file of the tables may keep what the Secrets of each database that was at this path hold, also once
  // that database is replaced or deleted. Whoever runs this keeps the file where only a user who may read all of
  // those databases can read it.
  const queryable = new TableQueryable(
    new Store(new BlobsBackend(nodeDatabase(database))),
    nodeDatabase(`${database}-tables`),
    new FunctionTable(explorerApp.functions),
  );
  const runtime = await Runtime.open(queryable, explorerApp);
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
