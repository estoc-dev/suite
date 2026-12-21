import type { DataOf, SchemaObject } from "@estoc/object";
import { integer, link, optional, schema, string } from "@estoc/schema";

/** must: a caller gives each call an `id` that no call still waiting on the same channel has. */
export const callSchema = schema("Call", { id: integer(), parameters: link() });

export type Call = DataOf<typeof callSchema>;

export const replySchema = schema("Reply", { id: integer(), result: optional(link()), error: optional(string()) });

export type Reply = DataOf<typeof replySchema>;

/**
 * must: a link in the parameters or the result that is written of a link alone names a blob that the receiver
 * holds, as a message attaches the blobs that its object holds and no others.
 */
export interface CallKind<P extends SchemaObject, R extends SchemaObject> {
  readonly parameters: P;
  readonly result: R;
}
