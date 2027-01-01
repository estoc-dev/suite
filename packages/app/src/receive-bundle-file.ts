import { decodeBundle } from "@estoc/bundle";
import { identitySchema } from "@estoc/identity";
import type { DataObject, TaggedObject } from "@estoc/object";
import { bytes, link, optional, schema } from "@estoc/schema";
import { actionOver, encodeInbound, type InboundObject } from "@estoc/task";

/**
 * - must: perform this on a file that was handed over out of band, as the Inbound it records names
 *   nothing that the file came by.
 * - must: give as `from` the one that the user says handed the file over, as nothing in the file is read for it.
 */
export const receiveBundleFile = actionOver(
  schema("Receive Bundle File", {
    file: bytes(),
    from: optional(link<DataObject<typeof identitySchema>>()),
  }),
  schema("Received Bundle File", { root: link<TaggedObject>(), inbound: link<InboundObject>() }),
  async (request, reading) => {
    const { file, from } = request.data;
    const bundle = decodeBundle(file);
    const source = from === undefined ? {} : { from: await request.readLinkedBlob(from.link) };
    const inbound = await encodeInbound(bundle, reading.scope, source);
    return { result: { root: await bundle.readRootOver(reading.scope), inbound }, roots: [inbound] };
  },
).taking("from", identitySchema);
