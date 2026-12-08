import { type CollectionQueryable, Tasks } from "@estoc/store";

export const tasksAt = (queryable: CollectionQueryable, at = 0): Tasks => new Tasks(queryable, () => at);
