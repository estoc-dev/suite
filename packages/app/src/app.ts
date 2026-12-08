import type { NamedFunction } from "@estoc/collection";
import type { ValueMap } from "@estoc/object";
import type { ListedAction } from "./action.ts";
import type { List } from "./list.ts";
import type { Trigger } from "./trigger.ts";

export interface App {
  readonly lists: readonly List[];
  readonly actions: readonly ListedAction[];
  readonly triggers: readonly Trigger[];
  /** must: holds each function that an index read by the lists, by the actions or by the triggers names. */
  readonly functions: readonly NamedFunction<ValueMap>[];
}
