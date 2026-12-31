import { decodeBundle } from "@estoc/bundle";
import { identitySchema } from "@estoc/identity";
import type { DataObject, LinkValue, TaggedObject } from "@estoc/object";
import { bytes, link, optional, schema } from "@estoc/schema";
import {
  actionOver,
  encodeCollectionInbound,
  encodeInbound,
  type InboundObject,
  type InboundSource,
} from "@estoc/task";

type IdentityObject = DataObject<typeof identitySchema>;

const handedFileFields = { file: bytes(), from: optional(link<IdentityObject>()) };

const readInboundSource = async (request: TaggedObject, from?: LinkValue<IdentityObject>): Promise<InboundSource> =>
  from === undefined ? {} : { from: await request.readLinkedBlob(from.link) };

/**
 * - must: perform this on a file that was handed over out of band, as the Inbound it records names
 *   nothing that the file came by.
 * - must: give as `from` the one that the user says handed the file over, as nothing in the file is read for it.
 */
export const receiveBundleFile = actionOver(
  schema("Receive Bundle File", handedFileFields),
  schema("Received Bundle File", { root: link<TaggedObject>(), inbound: link<InboundObject>() }),
  async (request, reading) => {
    const { file, from } = request.data;
    const bundle = decodeBundle(file);
    const inbound = await encodeInbound(bundle, reading.scope, await readInboundSource(request, from));
    return { result: { root: await bundle.readRootOver(reading.scope), inbound }, roots: [inbound] };
  },
).taking("from", identitySchema);

/**
 * - must: perform this on a file that was handed over out of band as a collection, where the roots of its
 *   Collection are what was handed over, as the Inbound it records names nothing that the file came by.
 * - must: give as `from` the one that the user says handed the file over, as nothing in the file is read for it.
 */
export const receiveCollectionFile = actionOver(
  schema("Receive Collection File", handedFileFields),
  schema("Received Collection File", { inbound: link<InboundObject>() }),
  async (request, reading) => {
    const { file, from } = request.data;
    const inbound = await encodeCollectionInbound(
      decodeBundle(file),
      reading.scope,
      await readInboundSource(request, from),
    );
    return { result: { inbound }, roots: [inbound] };
  },
).taking("from", identitySchema);
