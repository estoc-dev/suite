import type { Schema, ValueMap } from "@estoc/object";
import { type Action, type ActionOutcome, perform, type Tasks } from "@estoc/store";

/** why: `perform` takes any `ValueMap` and validates it, as a request is read with no schema in hand. */
export interface ListedAction {
  readonly requestSchema: Schema;
  readonly resultSchema: Schema;
  readonly targetSchemas: { readonly [field: string]: Schema | undefined };
  perform(tasks: Tasks, request: ValueMap): Promise<ActionOutcome<ValueMap>>;
}

export function listedAction<Q extends ValueMap, R extends ValueMap, E extends object>(
  action: Action<Q, R, E>,
  environment: E,
): ListedAction {
  return {
    requestSchema: action.requestSchema,
    resultSchema: action.resultSchema,
    targetSchemas: action.targetSchemas,
    perform: (tasks, request) => perform(tasks, action, action.requestSchema.validate(request), environment),
  };
}
