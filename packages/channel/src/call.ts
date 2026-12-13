import type { SchemaObject, ValueMap } from "@estoc/object";
import { type DataOf, integer, link, optional, schema, string } from "@estoc/schema";

/** must: a caller gives each call an `id` that no call still waiting on the same channel has. */
export const callSchema = schema("Call", { id: integer(), parameters: link() });

export type Call = DataOf<typeof callSchema>;

export const replySchema = schema("Reply", { id: integer(), result: optional(link()), error: optional(string()) });

export type Reply = DataOf<typeof replySchema>;

/**
 * must: attach to a message what its receiver is to read by a link in the parameters or the result, unless
 * the receiver holds that already, as neither the link nor its field says which of the two it is.
 */
export interface CallKind<P extends ValueMap, R extends ValueMap> {
  readonly parameters: SchemaObject<P>;
  readonly result: SchemaObject<R>;
}
