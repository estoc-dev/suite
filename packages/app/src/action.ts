import type { SchemaObject, ValueMap } from "@estoc/object";
import { type Action, type ActionOutcome, perform, type Tasks } from "@estoc/task";

/**
 * why: `perform` takes any `ValueMap` and validates it, as the runtime picks the action by the type of a
 * request it read, and holds no TypeScript type for its data.
 */
export interface ListedAction<Q extends SchemaObject = SchemaObject, R extends SchemaObject = SchemaObject> {
  readonly requestSchema: Q;
  readonly resultSchema: R;
  readonly targetSchemas: { readonly [field: string]: SchemaObject | undefined };
  perform(tasks: Tasks, request: ValueMap): Promise<ActionOutcome<R>>;
}

export function listedAction<Q extends SchemaObject, R extends SchemaObject>(action: Action<Q, R>): ListedAction<Q, R>;
export function listedAction<Q extends SchemaObject, R extends SchemaObject, E extends object>(
  action: Action<Q, R, E>,
  environment: E,
): ListedAction<Q, R>;
export function listedAction<Q extends SchemaObject, R extends SchemaObject>(
  action: Action<Q, R>,
  environment: object = {},
): ListedAction<Q, R> {
  return {
    requestSchema: action.requestSchema,
    resultSchema: action.resultSchema,
    targetSchemas: action.targetSchemas,
    perform: (tasks, request) => perform(tasks, action, action.requestSchema.validate(request), environment),
  };
}
