import type { Bundle } from "@estoc/bundle";
import type { DataObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { type InboundObject, type Reading, ReceiveBundleTask, Tasks } from "../src/index.ts";

export const tasksAt = (queryable: Queryable, at = 0): Tasks => new Tasks(queryable, () => at);

export const readingOf = (queryable: Queryable, at = 0): Promise<Reading> => new Tasks(queryable, () => at).reading();

export const receiveBundle = async (tasks: Tasks, bundle: Bundle, via?: DataObject): Promise<InboundObject> =>
  tasks.run(new ReceiveBundleTask(bundle.rootOver(await tasks.reading()), via));
