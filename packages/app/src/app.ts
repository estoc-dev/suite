import type { ValueMap } from "@estoc/object";
import type { NamedFunction } from "@estoc/store";
import type { ListedAction } from "./action.ts";
import type { List } from "./list.ts";

export interface App {
  readonly lists: readonly List[];
  readonly actions: readonly ListedAction[];
  /** must: holds each function that an index read by the lists or by the actions names. */
  readonly functions: readonly NamedFunction<ValueMap>[];
}
