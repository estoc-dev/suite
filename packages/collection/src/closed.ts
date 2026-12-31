import { type Blob, type Closure, checkObject, type Link, readReachedBlobs, Scope, TaggedObject } from "@estoc/object";
import { Collection } from "./collection.ts";
import { type CollectionObject, computeCollectionName } from "./collection-object.ts";

/**
 * must: an implementation gives as its blobs the roots and every blob that links lead to from them, gives for a
 * link the blob among them that has it and nothing for any other link, gives as `scope` what `get` gives, and
 * gives as its name what `computeCollectionName` gives of its roots.
 * must: each object that an implementation gives, as a root, among its blobs or for a link, reads its whole closure
 * through its own scope.
 * why: an object given is not made again to read these blobs alone the way `Closure` makes its root, which would
 * give a `DataObject` as a `TaggedObject`, without its schema and the data validated by it. The scope of such an
 * object may so give a blob that `get` does not.
 */
export interface Closed<C extends Collection<Blob>> {
  readonly scope: Scope;
  readName(): Promise<Link<unknown>>;
  get(link: Link<unknown>): Promise<Blob | undefined>;
  readRoots(): Promise<C>;
  readBlobs(): Promise<Collection<Blob>>;
}

const closedCollectionReading = <C extends Collection<Blob>>(
  readRoots: () => Promise<C>,
  readBlobs: () => Promise<Collection<Blob>>,
): Closed<C> => {
  const get = async (link: Link<unknown>) => (await readBlobs()).get(link);
  const readName = async () => computeCollectionName(Array.from(await readRoots(), ({ link }) => link));
  return { scope: new Scope(get), readName, get, readRoots, readBlobs };
};

const closedCollectionHolding = <C extends Collection<Blob>>(roots: C, blobs: Collection<Blob>): Closed<C> =>
  closedCollectionReading(
    async () => roots,
    async () => blobs,
  );

async function readBlobsReachedFrom(root: Blob): Promise<Blob[]> {
  const object = checkObject(root);
  return object instanceof TaggedObject ? readReachedBlobs(object) : [root];
}

/**
 * must: the caller keeps the scope of each root that is an object readable for as long as links are followed from
 * any object that the collection gives or the collection is split.
 */
export async function readClosedCollection<C extends Collection<Blob>>(roots: C): Promise<Closed<C>> {
  const reachedBlobs = await Array.fromAsync(roots, (root) => readBlobsReachedFrom(root));
  return closedCollectionHolding(roots, new Collection(reachedBlobs.flat()));
}

/**
 * must: the caller keeps the scope of the object readable for as long as links are followed from any object that the
 * collection gives or the collection is split.
 */
export async function readClosedCollectionOf(object: CollectionObject): Promise<Closed<Collection<Blob>>> {
  const roots = await Array.fromAsync(object.data.roots, ({ link }) => object.readLinkedBlob(link));
  return readClosedCollection(new Collection(roots));
}

export const closedCollectionOf = (closure: Closure): Closed<Collection<TaggedObject>> =>
  closedCollectionHolding(new Collection([closure.root]), new Collection(closure.blobs.values()));

export const closedBlobsOf = (collection: Closed<Collection<Blob>>): Closed<Collection<Blob>> =>
  closedCollectionReading(
    () => collection.readBlobs(),
    () => collection.readBlobs(),
  );

const unionOf = <T extends Blob>(collections: readonly Collection<T>[]): Collection<T> =>
  new Collection(collections.flatMap((collection) => [...collection]));

export const mergeClosedCollections = <T extends Blob>(
  parts: readonly Closed<Collection<T>>[],
): Closed<Collection<T>> =>
  closedCollectionReading(
    async () => unionOf(await Array.fromAsync(parts, (part) => part.readRoots())),
    async () => unionOf(await Array.fromAsync(parts, (part) => part.readBlobs())),
  );

export async function splitClosedCollection<T extends Blob>(
  whole: Closed<Collection<T>>,
): Promise<Closed<Collection<T>>[]> {
  const roots = await whole.readRoots();
  return Array.fromAsync(roots, (root) => readClosedCollection(new Collection([root])));
}
