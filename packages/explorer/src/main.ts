import { Runtime } from "@estoc/app";
import { FunctionTable, SqliteBackend, Store } from "@estoc/store";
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
  const store = new Store(
    new SqliteBackend(
      nodeDatabases({ blobsFile: { path: database }, keptOutcomesFile: { path: `${database}-outcomes` } }),
    ),
    new FunctionTable(explorerApp.functions),
  );
  const server = await serve(new Runtime(store, explorerApp), pages, Number(port));
  // why: the database is left open, as an action that is still being performed writes to it after the
  // server has closed, and the process ends once none is.
  const stop = () => server.close();
  process.once("SIGTERM", stop).once("SIGINT", stop);
  console.log(`${database} is shown at ${server.origin}`);
}
