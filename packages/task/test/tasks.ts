import type { Queryable } from "@estoc/query";
import { type Reading, Tasks } from "../src/index.ts";

export const tasksAt = (queryable: Queryable, at = 0): Tasks => new Tasks(queryable, () => at);

export const readingOf = (queryable: Queryable, at = 0): Promise<Reading> => new Tasks(queryable, () => at).reading();
