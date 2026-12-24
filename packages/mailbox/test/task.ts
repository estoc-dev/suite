import type { Queryable } from "@estoc/query";
import { Tasks } from "@estoc/task";

export const tasksAt = (queryable: Queryable, at = 0): Tasks => new Tasks(queryable, () => at);

export { receiveObject } from "../../task/test/tasks.ts";
