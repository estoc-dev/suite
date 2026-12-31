import type { Bundle } from "@estoc/bundle";
import { Collection, type CollectionObject, encodeCollection } from "@estoc/collection";
import type { identitySchema } from "@estoc/identity";
import { type DataObject, type DataOf, type DataWithTargetsOf, encodeObject, type Scope } from "@estoc/object";
import { link, optional, schema } from "@estoc/schema";

/**
 * - must: give as `from` the identity that handed the collection to the receiver, and leave it out where the
 *   receiver does not know who that is, even where a member of the collection bears a signature that verifies.
 * - must: leave `via` out only for what was handed over out of band.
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
 * - must: the Inbound says only that the bundle came in, so a reader of it verifies what it reads itself.
 * - must: record a bundle that came in with its Inbound as the root; it is a rule for programs, which the store
 *   does not enforce.
 * - why: the root is read over `scope`, as a bundle may leave out what its receiver holds.
 * - why: the Collection is written here, of the root alone, so what came in as one object is read the way a
 *   Collection that was handed over is.
 */
export async function encodeInbound(bundle: Bundle, scope: Scope, source: InboundSource = {}): Promise<InboundObject> {
  const collection = encodeCollection(new Collection([await bundle.readRootOver(scope)]));
  return encodeObject(inboundSchema, { ...source, collection });
}
