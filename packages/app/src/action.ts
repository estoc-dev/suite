import { DataObject, type SchemaObject, type TaggedObject } from "@estoc/object";
import type { Action, ActionOutcome, Clock, Reading } from "@estoc/task";

export interface ListedAction<Q extends SchemaObject = SchemaObject, R extends SchemaObject = SchemaObject> {
  readonly requestSchema: Q;
  readonly resultSchema: R;
  readonly targetSchemas: { readonly [field: string]: SchemaObject | undefined };
  readonly isPerformedOnce: boolean;
  readonly perform: (request: TaggedObject, reading: Reading, clock: Clock) => Promise<ActionOutcome<R>>;
}

export function listedAction<Q extends SchemaObject, R extends SchemaObject>(action: Action<Q, R>): ListedAction<Q, R> {
  return {
    requestSchema: action.requestSchema,
    resultSchema: action.resultSchema,
    targetSchemas: action.targetSchemas,
    isPerformedOnce: action.isPerformedOnce,
    perform: async (request, reading, clock) =>
      action.perform(new DataObject(request, action.requestSchema), reading, clock),
  };
}
