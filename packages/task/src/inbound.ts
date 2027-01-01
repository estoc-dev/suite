import type { Bundle } from "@estoc/bundle";
import { collectionSchema } from "@estoc/collection";
import type { identitySchema } from "@estoc/identity";
import {
  type DataObject,
  type DataOf,
  type DataWithTargetsOf,
  encodeObject,
  type Link,
  type Scope,
  type TaggedObject,
} from "@estoc/object";
import { type ObjectQuery, type RowQuery, roots } from "@estoc/query";
import { link, optional, schema } from "@estoc/schema";

/**
 * - must: give as `from` the identity that handed the object to the receiver, and leave it out where the receiver
 *   does not know who that is, even where the object or one it links to bears a signature that verifies.
 * - must: leave `via` out only for what was handed over out of band.
 * - must: an Inbound says only that the object came in, so a reader of it verifies what it reads itself.
 * - must: record what came in with its Inbound as the root; it is a rule for programs, which the store does not
 *   enforce.
 * - why: it holds no time, as when a blob came in is told by the store that took it.
 */
export const inboundSchema = schema("Inbound", {
  from: optional(link<DataObject<typeof identitySchema>>()),
  object: link<TaggedObject>(),
  via: optional(link<DataObject>()),
});

export type InboundData = DataOf<typeof inboundSchema>;

export type InboundObject = DataObject<typeof inboundSchema>;

export type InboundSource = Omit<DataWithTargetsOf<typeof inboundSchema>, "object">;

/** why: the root is read over `scope`, as a bundle may leave out what its receiver holds. */
export async function encodeInbound(bundle: Bundle, scope: Scope, source: InboundSource = {}): Promise<InboundObject> {
  return encodeObject(inboundSchema, { ...source, object: await bundle.readRootOver(scope) });
}

export const recordedInbounds: RowQuery<typeof inboundSchema> = roots.rowsOf(inboundSchema);

export const objectsReceivedFrom = (identity: Link<unknown>): ObjectQuery =>
  recordedInbounds.rowsWhere("from", identity).blobsLinkedAt("object").objects();

export const collectionsReceivedFrom = (identity: Link<unknown>): RowQuery<typeof collectionSchema> =>
  objectsReceivedFrom(identity).rowsOf(collectionSchema);
