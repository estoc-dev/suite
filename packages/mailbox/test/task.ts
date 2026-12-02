import { type Store, type Task, Tasks } from "@estoc/store";

/** A task of `store` whose time is `at`, kept after its run: it reads what the store held when it was run. */
export const taskOf = (store: Store, at = 0): Promise<Task> => new Tasks(store, () => at).run(async (task) => task);
