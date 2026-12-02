import { type Bytes, blobsOf, type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { type DataOf, link, optional, schema, unixMilliseconds } from "@estoc/schema";
import type { Task } from "./task.ts";

/**
 * - must: read `at` as by the clock of the device that wrote the object.
 * - must: leave `via` out only for what was handed over out of band.
 */
export const inboundSchema = schema("Inbound", {
  bundle: link<never>(),
  at: unixMilliseconds(),
  via: optional(link<EncodedObject>()),
});

export type InboundData = DataOf<typeof inboundSchema>;

export type InboundObject = EncodedObject<InboundData>;

export interface ReceivedBundle {
  readonly link: Link<never>;
  blobs(): Iterable<Bytes<unknown>>;
}

/**
 * - must: the Inbound says only that the bundle came in, so a reader of it verifies what it reads
 *   itself.
 * - why: the bundle is written first and the Inbound recorded after, so a stop in between leaves a
 *   bundle that the store holds with no record of it, and not a record of a bundle it lacks.
 * - must: receive this way what comes from elsewhere; it is a rule for programs, which the store does
 *   not enforce.
 */
export async function receiveBundle(bundle: ReceivedBundle, task: Task, via?: EncodedObject): Promise<InboundObject> {
  const data: InboundData = { bundle: new LinkValue(bundle.link), at: task.at };
  const inbound = encodeObject(inboundSchema, via === undefined ? data : { ...data, via: new LinkValue(via.link) });
  const viaBlobs = via === undefined ? [] : blobsOf(via);
  await task.write({ roots: [bundle.link], blobs: bundle.blobs() });
  await task.record({ statements: [inbound.link], blobs: [...blobsOf(inbound), ...viaBlobs] });
  return inbound;
}
