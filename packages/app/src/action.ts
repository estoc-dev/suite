import { DataObject, type SchemaObject, type TaggedObject } from "@estoc/object";
import { type Action, type ActionOutcome, perform, type Tasks } from "@estoc/task";

export interface ListedAction<Q extends SchemaObject = SchemaObject, R extends SchemaObject = SchemaObject> {
  readonly requestSchema: Q;
  readonly resultSchema: R;
  readonly targetSchemas: { readonly [field: string]: SchemaObject | undefined };
  readonly perform: (tasks: Tasks, request: TaggedObject) => Promise<ActionOutcome<R>>;
}

export function listedAction<Q extends SchemaObject, R extends SchemaObject>(action: Action<Q, R>): ListedAction<Q, R> {
  return {
    requestSchema: action.requestSchema,
    resultSchema: action.resultSchema,
    targetSchemas: action.targetSchemas,
    perform: async (tasks, request) => perform(tasks, action, new DataObject(request, action.requestSchema)),
  };
}
