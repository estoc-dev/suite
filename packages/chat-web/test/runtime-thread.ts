import { workerData } from "node:worker_threads";
import { Runtime } from "@estoc/app";
import { portChannel } from "@estoc/channel";
import { chatApp } from "@estoc/chat/app";
import { BlobsBackend, CollectionQueryable, FunctionTable, OutcomesBackend } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";

const { calls, growth } = workerData as { readonly calls: MessagePort; readonly growth: MessagePort };
const runtime = new Runtime(
  new CollectionQueryable(new OutcomesBackend(new BlobsBackend(nodeDatabases())), new FunctionTable(chatApp.functions)),
  chatApp,
);
void runtime.serve(portChannel(calls));
void runtime.tellOfGrowth(portChannel(growth));
// why: the thread is terminated to end the triggers, as a page ends those of its worker.
void runtime.runTriggers(new AbortController().signal);
