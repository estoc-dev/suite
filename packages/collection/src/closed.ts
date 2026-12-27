import { type Blob, type Closure, checkObject, readReachedBlobs, type Scope, TaggedObject } from "@estoc/object";
import { Collection } from "./collection.ts";

/**
 * must: an implementation gives as its blobs the roots and every blob that links lead to from them, and gives for a
 * link the blob among them that has it, which is the root where a root has it, and nothing for any other link.
 * must: each object that an implementation gives, as a root, among its blobs or for a link, reads its whole closure
 * through its own scope.
 * why: an object given is not made again to read these blobs alone the way `Closure` makes its root, which would
 * give a `DataObject` as a `TaggedObject`, without its schema and the data validated by it. Its scope may so give a
 * blob that `get` does not.
 */
export interface Closed<C extends Collection<Blob>> extends Scope {
  readRoots(): Promise<C>;
  readBlobs(): Promise<Collection<Blob>>;
}

const closedCollectionReading = <C extends Collection<Blob>>(
  readRoots: () => Promise<C>,
  readBlobs: () => Promise<Collection<Blob>>,
): Closed<C> => ({
  get: async (link) => (await readBlobs()).get(link),
  readRoots,
  readBlobs,
});

// why: the roots come last, as a link may lead to an object that has the link of a root and is not the root.
const blobsGivingRoots = (reachedBlobs: Iterable<Blob>, roots: Iterable<Blob>): Collection<Blob> =>
  new Collection([...reachedBlobs, ...roots]);

function closedCollectionHolding<C extends Collection<Blob>>(roots: C, reachedBlobs: Iterable<Blob>): Closed<C> {
  const blobs = blobsGivingRoots(reachedBlobs, roots);
  return closedCollectionReading(
    async () => roots,
    async () => blobs,
  );
}

async function readBlobsReachedFrom(root: Blob): Promise<Blob[]> {
  const object = checkObject(root);
  return object instanceof TaggedObject ? readReachedBlobs(object) : [root];
}

/**
 * must: the caller keeps the scope of each root that is an object readable for as long as links are followed from
 * the objects given or the collection is split.
 */
export async function readClosedCollection<C extends Collection<Blob>>(roots: C): Promise<Closed<C>> {
  const reachedBlobs = await Array.fromAsync(roots, (root) => readBlobsReachedFrom(root));
  return closedCollectionHolding(roots, reachedBlobs.flat());
}

export const closedCollectionOf = (closure: Closure): Closed<Collection<TaggedObject>> =>
  closedCollectionHolding(new Collection([closure.root]), closure.blobs.values());

export const closedBlobsOf = (collection: Closed<Collection<Blob>>): Closed<Collection<Blob>> =>
  closedCollectionReading(
    () => collection.readBlobs(),
    () => collection.readBlobs(),
  );

const unionOf = <T extends Blob>(collections: readonly Collection<T>[]): Collection<T> =>
  new Collection(collections.flatMap((collection) => [...collection]));

export function mergeClosedCollections<T extends Blob>(parts: readonly Closed<Collection<T>>[]): Closed<Collection<T>> {
  const readRoots = async () => unionOf(await Array.fromAsync(parts, (part) => part.readRoots()));
  return closedCollectionReading(readRoots, async () =>
    blobsGivingRoots(unionOf(await Array.fromAsync(parts, (part) => part.readBlobs())), await readRoots()),
  );
}

export async function splitClosedCollection<T extends Blob>(
  whole: Closed<Collection<T>>,
): Promise<Closed<Collection<T>>[]> {
  const roots = await whole.readRoots();
  return Array.fromAsync(roots, (root) => readClosedCollection(new Collection([root])));
}
