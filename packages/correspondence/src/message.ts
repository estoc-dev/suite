import type { DataOf, TaggedObject } from "@estoc/object";
import { link, schema, unixMilliseconds } from "@estoc/schema";

/**
 * why: a Message does not name who it is from. Whoever signs it says so, and a field beside the
 * signature would be a second answer that may differ from the first.
 */
export const messageSchema = schema("Message", { to: link(), body: link<TaggedObject>(), at: unixMilliseconds() });

export type MessageData = DataOf<typeof messageSchema>;
