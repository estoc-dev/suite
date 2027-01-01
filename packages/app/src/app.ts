import type { SchemaObject } from "@estoc/object";
import type { NamedFunction } from "@estoc/query";
import type { Service } from "@estoc/task";
import type { ListedAction } from "./action.ts";
import type { List } from "./list.ts";
import type { Trigger } from "./trigger.ts";

export interface App {
  readonly lists: readonly List[];
  readonly actions: readonly ListedAction[];
  readonly triggers: readonly Trigger[];
  /** must: holds each function that the rows read by the lists, the actions, the triggers or the services name. */
  readonly functions: readonly NamedFunction<SchemaObject>[];
  /** must: holds each service whose answers the lists, the actions or the triggers read. */
  readonly services: readonly Service[];
}
