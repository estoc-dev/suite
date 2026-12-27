import assert from "node:assert/strict";
import { MessagePort, workerData } from "node:worker_threads";
import { Runtime } from "@estoc/app";
import { portChannel } from "@estoc/channel";
import { chatApp } from "@estoc/chat/app";
import { FunctionTable } from "@estoc/query";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { newRecordStore } from "../../../record/test/stores.ts";

const { calls, growth } = workerData;
assert(calls instanceof MessagePort && growth instanceof MessagePort);
const runtime = new Runtime(
  new TableQueryable(
    newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(chatApp.functions),
  ),
  chatApp,
);
void runtime.serve(portChannel(calls));
void runtime.tellOfGrowth(portChannel(growth));
// why: the thread is terminated to end the triggers, as a page ends those of its worker.
void runtime.runTriggers(new AbortController().signal);
