import type { identitySchema } from "@estoc/identity";
import type { DataObject, DataOf, Link, TaggedObject } from "@estoc/object";
import { type ObjectQuery, type RowQuery, roots } from "@estoc/query";
import { link, optional, schema } from "@estoc/schema";

/**
 * - must: give as `from` the identity that handed the object to the receiver, and leave it out where the receiver
 *   does not know who that is, even where the object or one it links to bears a signature that verifies.
 * - must: an Inbound says only that the object came in, so take what a Signature that came with it signs for the
 *   word of its identity only where the store recorded that the Signature verifies.
 * - must: record what came in with its Inbound as the root; it is a rule for programs, which the store does not
 *   enforce.
 * - why: it holds no time, as when a blob came in is told by the store that took it.
 * - why: it does not say which way the object came in, as the object is the same to its receiver whichever way that
 *   was, and `from` says who handed it over.
 */
export const inboundSchema = schema("Inbound", {
  from: optional(link<DataObject<typeof identitySchema>>()),
  object: link<TaggedObject>(),
});

export type InboundData = DataOf<typeof inboundSchema>;

export type InboundObject = DataObject<typeof inboundSchema>;

export const recordedInbounds: RowQuery<typeof inboundSchema> = roots.rowsOf(inboundSchema);

export const objectsReceivedFrom = (identity: Link<unknown>): ObjectQuery =>
  recordedInbounds.rowsWhere("from", identity).blobsLinkedAt("object").objects();
