import { type Store, type Task, Tasks } from "@estoc/store";

export const taskOf = (store: Store, at = 0): Promise<Task> => new Tasks(store, () => at).run(async (task) => task);
