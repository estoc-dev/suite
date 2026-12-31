import type { Bundle } from "@estoc/bundle";
import { Collection, type CollectionObject, collectionSchema, encodeCollection } from "@estoc/collection";
import type { identitySchema } from "@estoc/identity";
import { DataObject, type DataOf, type DataWithTargetsOf, encodeObject, type Link, type Scope } from "@estoc/object";
import { type Query, type RowQuery, roots } from "@estoc/query";
import { link, optional, schema } from "@estoc/schema";

/**
 * - must: give as `from` the identity that handed the collection to the receiver, and leave it out where the
 *   receiver does not know who that is, even where a member of the collection bears a signature that verifies.
 * - must: leave `via` out only for what was handed over out of band.
 * - must: an Inbound says only that the collection came in, so a reader of it verifies what it reads itself.
 * - must: record what came in with its Inbound as the root; it is a rule for programs, which the store does not
 *   enforce.
 * - why: it holds no time, as when a blob came in is told by the store that took it.
 */
export const inboundSchema = schema("Inbound", {
  from: optional(link<DataObject<typeof identitySchema>>()),
  collection: link<CollectionObject>(),
  via: optional(link<DataObject>()),
});

export type InboundData = DataOf<typeof inboundSchema>;

export type InboundObject = DataObject<typeof inboundSchema>;

export type InboundSource = Omit<DataWithTargetsOf<typeof inboundSchema>, "collection">;

/**
 * - why: the root is read over `scope`, as a bundle may leave out what its receiver holds.
 * - why: the Collection is written here, of the root alone, so what came in as one object is read the way a
 *   Collection that was handed over is.
 */
export async function encodeInbound(bundle: Bundle, scope: Scope, source: InboundSource = {}): Promise<InboundObject> {
  const collection = encodeCollection(new Collection([await bundle.readRootOver(scope)]));
  return encodeObject(inboundSchema, { ...source, collection });
}

/**
 * must: give a bundle here only where the roots of its Collection are what was handed over, and to `encodeInbound`
 * where the Collection is itself the one object handed over; the root of the bundle reads the same in both.
 */
export async function encodeCollectionInbound(
  bundle: Bundle,
  scope: Scope,
  source: InboundSource = {},
): Promise<InboundObject> {
  const collection = new DataObject(await bundle.readRootOver(scope), collectionSchema);
  return encodeObject(inboundSchema, { ...source, collection });
}

export const recordedInbounds: RowQuery<typeof inboundSchema> = roots.rowsOf(inboundSchema);

export const collectionsReceivedFrom = (identity: Link<unknown>): RowQuery<typeof collectionSchema> =>
  recordedInbounds.rowsWhere("from", identity).blobsLinkedAt("collection").rowsOf(collectionSchema);

export const blobsReceivedFrom = (identity: Link<unknown>): Query =>
  collectionsReceivedFrom(identity).rowsUnnestedAt("roots").blobsLinkedAt("item");
