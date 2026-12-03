import type { Schema, ValueMap } from "@estoc/object";
import { any, type DataOf, integer, optional, schema, string } from "@estoc/schema";

/** must: a caller gives each call an `id` that no call still waiting on the same channel has. */
export const callSchema = schema("Call", { id: integer(), name: string(), parameters: any() });

export type Call = DataOf<typeof callSchema>;

export const replySchema = schema("Reply", { id: integer(), result: optional(any()), error: optional(string()) });

export type Reply = DataOf<typeof replySchema>;

export interface CallKind<P extends ValueMap, R extends ValueMap> {
  readonly name: string;
  readonly parameters: Schema<P>;
  readonly result: Schema<R>;
}
