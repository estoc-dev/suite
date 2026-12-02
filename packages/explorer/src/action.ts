import type { Schema, ValueMap } from "@estoc/object";
import { type Action, type ActionOutcome, perform, type Tasks } from "@estoc/store";

/**
 * An action with the environment it is performed in, which takes as a request the data of an
 * object that was read with no schema in hand. It is bound to no store: whoever performs it gives
 * the tasks it runs.
 */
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
