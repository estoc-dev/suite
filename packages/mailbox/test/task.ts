import { type Store, Tasks } from "@estoc/store";

export const tasksAt = (store: Store, at = 0): Tasks => new Tasks(store, () => at);
