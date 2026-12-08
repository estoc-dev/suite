import type { CollectionQueryable } from "@estoc/collection";
import { Tasks } from "@estoc/task";

export const tasksAt = (queryable: CollectionQueryable, at = 0): Tasks => new Tasks(queryable, () => at);
