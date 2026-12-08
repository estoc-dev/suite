import type { Bytes, EncodedObject, Link } from "@estoc/object";
import { type DataOf, link, optional, schema, unixMilliseconds } from "@estoc/schema";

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
