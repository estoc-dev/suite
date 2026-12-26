import {
  type Blob,
  blobAt,
  type Closure,
  checkObject,
  readReachedBlobs,
  type Scope,
  TaggedObject,
} from "@estoc/object";
import { Collection } from "./collection.ts";

/**
 * must: an implementation gives as its blobs the roots and every blob that links lead to from them, and gives each
 * of those blobs for its link.
 * must: each object that an implementation gives, as a root, among its blobs or for a link, reads its whole closure
 * through its own scope.
 * why: `get` may give a blob for a link outside these blobs, which lets a snapshot or the result of a query answer
 * from its source. The objects given read through scopes that may hold more than these blobs as well, so a `get` that
 * gave nothing there would not keep a caller to them.
 */
export interface Closed<C extends Collection<Blob>> extends Scope {
  readRoots(): Promise<C>;
  readBlobs(): Promise<Collection<Blob>>;
}

const closedCollectionHolding = <C extends Collection<Blob>>(roots: C, blobs: Collection<Blob>): Closed<C> => ({
  get: async (link) => blobs.members.get(link),
  readRoots: async () => roots,
  readBlobs: async () => blobs,
});

async function readBlobsReachedFrom(root: Blob): Promise<Blob[]> {
  const object = checkObject(root);
  return object instanceof TaggedObject ? readReachedBlobs(object) : [root];
}

/**
 * why: a root is kept as it is given, and not made again as one that reads this collection the way `Closure` makes
 * its root, which would give a `DataObject` as a `TaggedObject`, without its schema and the data validated by it.
 * must: the caller keeps the scope of each root that is an object readable for as long as links are followed from
 * the objects given or the collection is split.
 */
export async function readClosedCollection<C extends Collection<Blob>>(roots: C): Promise<Closed<C>> {
  const reachedBlobs = await Promise.all(Array.from(roots.members.values(), readBlobsReachedFrom));
  return closedCollectionHolding(roots, new Collection(reachedBlobs.flat()));
}

export const closedCollectionOf = (closure: Closure): Closed<Collection<TaggedObject>> =>
  closedCollectionHolding(new Collection([closure.root]), new Collection(closure.blobs.values()));

export const closedBlobsOf = (collection: Closed<Collection<Blob>>): Closed<Collection<Blob>> => ({
  get: (link) => collection.get(link),
  readRoots: () => collection.readBlobs(),
  readBlobs: () => collection.readBlobs(),
});

const unionOf = <T extends Blob>(collections: readonly Collection<T>[]): Collection<T> =>
  new Collection(collections.flatMap(({ members }) => [...members.values()]));

export const mergeClosedCollections = <T extends Blob>(
  parts: readonly Closed<Collection<T>>[],
): Closed<Collection<T>> => ({
  async get(link) {
    for (const part of parts) {
      const blob = await blobAt(part, link);
      if (blob !== undefined) return blob;
    }
    return undefined;
  },
  readRoots: async () => unionOf(await Promise.all(parts.map((part) => part.readRoots()))),
  readBlobs: async () => unionOf(await Promise.all(parts.map((part) => part.readBlobs()))),
});

export async function splitClosedCollection<T extends Blob>(
  whole: Closed<Collection<T>>,
): Promise<Closed<Collection<T>>[]> {
  const roots = await whole.readRoots();
  return Promise.all(Array.from(roots.members.values(), (root) => readClosedCollection(new Collection([root]))));
}
