import type { CollectionQueryable } from "@estoc/collection";
import { type Reading, Tasks } from "../src/index.ts";

export const tasksAt = (queryable: CollectionQueryable, at = 0): Tasks => new Tasks(queryable, () => at);

export const readingOf = (queryable: CollectionQueryable, at = 0): Promise<Reading> =>
  new Tasks(queryable, () => at).reading();
