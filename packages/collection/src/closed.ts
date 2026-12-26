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
 * must: an implementation gives as its blobs the roots and every blob that links lead to from them, each object
 * among them reading what it links to, and gives each of those blobs for its link.
 */
export interface Closed<C extends Collection<Blob>> extends Scope {
  readRoots(): Promise<C>;
  readBlobs(): Promise<Collection<Blob>>;
}

const closedHolding = <C extends Collection<Blob>>(roots: C, blobs: Collection<Blob>): Closed<C> => ({
  get: async (link) => blobs.members.get(link),
  readRoots: async () => roots,
  readBlobs: async () => blobs,
});

async function readBlobsReachedFrom(root: Blob): Promise<Blob[]> {
  const object = checkObject(root);
  return object instanceof TaggedObject ? readReachedBlobs(object) : [root];
}

// why: a root is kept as it is given, and not made again as one that reads this collection the way `Closure`
// makes its root, which would give a root read by a schema as an object of none.
export async function readClosedCollection<C extends Collection<Blob>>(roots: C): Promise<Closed<C>> {
  const reachedBlobs = await Promise.all(Array.from(roots.members.values(), readBlobsReachedFrom));
  return closedHolding(roots, new Collection([...reachedBlobs.flat(), ...roots.members.values()]));
}

export const closedCollectionOf = (closure: Closure): Closed<Collection<TaggedObject>> =>
  closedHolding(new Collection([closure.root]), new Collection(closure.blobs.values()));

export const closedBlobsOf = (closed: Closed<Collection<Blob>>): Closed<Collection<Blob>> => ({
  get: (link) => closed.get(link),
  readRoots: () => closed.readBlobs(),
  readBlobs: () => closed.readBlobs(),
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
