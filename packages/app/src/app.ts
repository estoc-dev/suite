import type { SchemaObject } from "@estoc/object";
import type { Service } from "@estoc/task";
import type { ListedAction } from "./action.ts";
import type { List } from "./list.ts";
import type { Trigger } from "./trigger.ts";

export interface App {
  readonly lists: readonly List[];
  readonly actions: readonly ListedAction[];
  readonly triggers: readonly Trigger[];
  /** must: leaves out a service whose recorded answers the app only lists, as each that it holds is run. */
  readonly services: readonly Service[];
  /**
   * must: leaves out the schema of what only a service, an action or a trigger of the app states, such as the answer
   * to a request, as the lists, the actions and the services take a root for a statement recorded here.
   */
  readonly pageRootSchemas: readonly SchemaObject[];
}
