import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import { type DataObject, readReachedBlobs, type TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { type InboundObject, type Reading, ReceiveBundleTask, Tasks } from "../src/index.ts";

export const tasksAt = (queryable: Queryable, at = 0): Tasks => new Tasks(queryable, () => at);

export const readingOf = (queryable: Queryable, at = 0): Promise<Reading> => new Tasks(queryable, () => at).reading();

export const receiveBundle = (tasks: Tasks, bundle: Bundle, via?: DataObject): Promise<InboundObject> =>
  tasks.run(new ReceiveBundleTask(bundle, via));

export const receiveObject = async (tasks: Tasks, object: TaggedObject, via?: DataObject): Promise<InboundObject> =>
  receiveBundle(tasks, decodeBundle(encodeBundle(object.link, await readReachedBlobs(object))), via);
