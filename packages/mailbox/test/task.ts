import { type Queryable, Tasks } from "@estoc/store";

export const tasksAt = (queryable: Queryable, at = 0): Tasks => new Tasks(queryable, () => at);
