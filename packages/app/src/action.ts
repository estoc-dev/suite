import type { DataObject, SchemaObject } from "@estoc/object";
import { type Action, type ActionOutcome, perform, type Tasks } from "@estoc/task";

export interface ListedAction<Q extends SchemaObject = SchemaObject, R extends SchemaObject = SchemaObject> {
  readonly requestSchema: Q;
  readonly resultSchema: R;
  readonly targetSchemas: { readonly [field: string]: SchemaObject | undefined };
  /**
   * - why: a method and not a property, since the compiler compares the parameters of a method both ways, and would
   *   refuse a property where an app lists actions that take different requests.
   * - must: `request` is written to `requestSchema`, which the compiler does not check where `Q` is left out.
   */
  perform(tasks: Tasks, request: DataObject<Q>): Promise<ActionOutcome<R>>;
}

export function listedAction<Q extends SchemaObject, R extends SchemaObject>(action: Action<Q, R>): ListedAction<Q, R> {
  return {
    requestSchema: action.requestSchema,
    resultSchema: action.resultSchema,
    targetSchemas: action.targetSchemas,
    perform: (tasks, request) => perform(tasks, action, request),
  };
}
