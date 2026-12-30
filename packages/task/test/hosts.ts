import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import { type DataObject, encodeObject, readReachedBlobs, type TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { schema } from "@estoc/schema";
import { ActionHost, type Clock, encodeInbound, type InboundObject, type Reading } from "../src/index.ts";

export const hostAt = (queryable: Queryable, at = 0): ActionHost => new ActionHost(queryable, () => at);

export const readingOf = (queryable: Queryable): Promise<Reading> => hostAt(queryable).reading();

const nothing = encodeObject(schema("Nothing", {}), {});

/** why: what a test records with no action of its own is performed as one, so the host reads and commits for it. */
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

export const receiveBundle = (host: ActionHost, bundle: Bundle, via?: DataObject): Promise<InboundObject> =>
  recordAt(host, async (reading, clock) => {
    const inbound = await encodeInbound(bundle, reading.scope, clock(), via);
    return { output: inbound, roots: [inbound] };
  });

export const receiveObject = async (host: ActionHost, object: TaggedObject, via?: DataObject): Promise<InboundObject> =>
  receiveBundle(host, decodeBundle(encodeBundle(object.link, await readReachedBlobs(object))), via);

export const linksOf = (objects: readonly TaggedObject[]) => objects.map(({ link }) => link);
