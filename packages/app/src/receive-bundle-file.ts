import { decodeBundle } from "@estoc/bundle";
import type { TaggedObject } from "@estoc/object";
import { bytes, link, schema } from "@estoc/schema";
import { actionOver, encodeInbound, type InboundObject } from "@estoc/task";

/**
 * must: perform this on a file that was handed over out of band, as the Inbound it records names
 * nothing that the file came by.
 */
export const receiveBundleFile = actionOver(
  schema("Receive Bundle File", { file: bytes() }),
  schema("Received Bundle File", { root: link<TaggedObject>(), inbound: link<InboundObject>() }),
  async ({ data: { file } }, reading, clock) => {
    const inbound = await encodeInbound(decodeBundle(file), reading.scope, clock());
    return {
      result: { root: await inbound.readLinkedObject(inbound.data.bundle.link), inbound },
      roots: [inbound],
    };
  },
);
