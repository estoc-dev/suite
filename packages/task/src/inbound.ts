import type { Bundle } from "@estoc/bundle";
import {
  type DataObject,
  type DataOf,
  type DataWithTargetsOf,
  encodeObject,
  type Scope,
  type TaggedObject,
} from "@estoc/object";
import { link, optional, schema, type UnixMilliseconds, unixMilliseconds } from "@estoc/schema";

/** must: leave `via` out only for what was handed over out of band. */
export const inboundSchema = schema("Inbound", {
  bundle: link<TaggedObject>(),
  at: unixMilliseconds(),
  via: optional(link<DataObject>()),
});

export type InboundData = DataOf<typeof inboundSchema>;

export type InboundObject = DataObject<typeof inboundSchema>;

/**
 * - must: the Inbound says only that the bundle came in, so a reader of it verifies what it reads itself.
 * - must: give the Inbound as the root for what comes from elsewhere; it is a rule for programs, which the store
 *   does not enforce.
 * - why: the root is read over `scope`, as a bundle may leave out what its receiver holds.
 */
export async function encodeInbound(
  bundle: Bundle,
  scope: Scope,
  at: UnixMilliseconds,
  via?: DataObject,
): Promise<InboundObject> {
  const data: DataWithTargetsOf<typeof inboundSchema> = { bundle: await bundle.readRootOver(scope), at };
  return encodeObject(inboundSchema, via === undefined ? data : { ...data, via });
}
