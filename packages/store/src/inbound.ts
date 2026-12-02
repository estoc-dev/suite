import { type Bytes, blobsOf, type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { type DataOf, link, optional, schema, unixMilliseconds } from "@estoc/schema";
import type { Reading, TaskOutcome } from "./task.ts";

/** must: leave `via` out only for what was handed over out of band. */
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
 * - must: receive this way what comes from elsewhere; it is a rule for programs, which the store does
 *   not enforce.
 */
export async function receiveBundle(
  { bundle, via }: { readonly bundle: ReceivedBundle; readonly via?: EncodedObject | undefined },
  reading: Reading,
): Promise<TaskOutcome<InboundObject>> {
  const data: InboundData = { bundle: new LinkValue(bundle.link), at: reading.at };
  const inbound = encodeObject(inboundSchema, via === undefined ? data : { ...data, via: new LinkValue(via.link) });
  const viaBlobs = via === undefined ? [] : blobsOf(via);
  return {
    output: inbound,
    batch: {
      roots: [bundle.link],
      statements: [inbound.link],
      blobs: [...bundle.blobs(), ...blobsOf(inbound), ...viaBlobs],
    },
  };
}
