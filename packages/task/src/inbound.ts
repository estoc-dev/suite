import type { Blob, DataObject, Link, TaggedObject } from "@estoc/object";
import { type DataOf, link, optional, schema, unixMilliseconds } from "@estoc/schema";

/** must: leave `via` out only for what was handed over out of band. */
export const inboundSchema = schema("Inbound", {
  bundle: link<TaggedObject>(),
  at: unixMilliseconds(),
  via: optional(link<DataObject>()),
});

export type InboundData = DataOf<typeof inboundSchema>;

export type InboundObject = DataObject<InboundData>;

export interface ReceivedBundle {
  readonly link: Link<TaggedObject>;
  blobs(): Iterable<Blob>;
}
