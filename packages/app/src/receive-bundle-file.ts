import { decodeBundle } from "@estoc/bundle";
import { identitySchema } from "@estoc/identity";
import { DataObject, type LinkValue, type TaggedObject } from "@estoc/object";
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
  from === undefined ? {} : { from: new DataObject(await request.readLinkedObject(from.link), identitySchema) };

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
 * must: perform this as `receiveBundleFile` is performed, and only on a file that was handed over as a collection,
 * as `encodeCollectionInbound` asks.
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
