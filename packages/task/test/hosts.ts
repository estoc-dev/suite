import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import { collectionSchema } from "@estoc/collection";
import { DataObject, encodeObject, type Link, readReachedBlobs, type TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { schema } from "@estoc/schema";
import {
  ActionHost,
  type Clock,
  encodeCollectionInbound,
  encodeInbound,
  type InboundObject,
  type InboundSource,
  type Reading,
} from "../src/index.ts";

export const hostAt = (queryable: Queryable, at = 0): ActionHost => new ActionHost(queryable, () => at);

export const readingOf = (queryable: Queryable): Promise<Reading> => hostAt(queryable).reading();

const nothing = encodeObject(schema("Nothing", {}), {});

export async function recordAt<O>(
  host: ActionHost,
  write: (reading: Reading, clock: Clock) => Promise<{ readonly output: O; readonly roots: Iterable<TaggedObject> }>,
): Promise<O> {
  const written = Promise.withResolvers<O>();
  await host.perform(
    {
      perform: async (_, reading, clock) => {
        const { output, roots } = await write(reading, clock);
        written.resolve(output);
        return { result: nothing, roots: Array.from(roots) };
      },
    },
    nothing,
  );
  return written.promise;
}

const recordInbound = (
  host: ActionHost,
  encode: (reading: Reading) => Promise<InboundObject>,
): Promise<InboundObject> =>
  recordAt(host, async (reading) => {
    const inbound = await encode(reading);
    return { output: inbound, roots: [inbound] };
  });

export const receiveBundle = (host: ActionHost, bundle: Bundle, source?: InboundSource): Promise<InboundObject> =>
  recordInbound(host, (reading) => encodeInbound(bundle, reading.scope, source));

export const receiveCollectionBundle = (
  host: ActionHost,
  bundle: Bundle,
  source?: InboundSource,
): Promise<InboundObject> => recordInbound(host, (reading) => encodeCollectionInbound(bundle, reading.scope, source));

export const receiveObject = async (host: ActionHost, object: TaggedObject): Promise<InboundObject> =>
  receiveBundle(host, decodeBundle(encodeBundle(object.link, await readReachedBlobs(object))));

export async function readCollectionRootLinks(inbound: InboundObject): Promise<Link<unknown>[]> {
  const collection = new DataObject(await inbound.readLinkedObject(inbound.data.collection.link), collectionSchema);
  return Array.from(collection.data.roots, ({ link }) => link);
}

export const linksOf = (objects: readonly TaggedObject[]) => objects.map(({ link }) => link);
