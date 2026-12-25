import {
  type Blob,
  Closure,
  decodeBlob,
  ExtendedScope,
  encodeObject,
  Reference,
  type Scope,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { type Batch, BlobsBackend, blobsAtRevision, RefusedBatch, Store } from "../src/index.ts";
import { runOn } from "../src/sqlite.ts";
import { sortedLinksIn, sortedRootsIn } from "./blobs-backend.ts";
import { memoryDatabase } from "./databases.ts";

const noBlobs: Scope = { get: async () => undefined };

const pointerSchema = schema("Pointer", { name: string(), to: link() });
const pointer = (name: string, to: Blob) => encodeObject(pointerSchema, { name, to: Reference.fromBlob(to) });

const plain = decodeBlob(new TextEncoder().encode("P"));
const inner = pointer("B", plain);
const outer = pointer("A", inner);

function sides() {
  const backend = new BlobsBackend(memoryDatabase());
  return { backend, store: new Store(backend) };
}

async function commitEach(store: Store, batches: readonly Batch[]): Promise<number[]> {
  const revisions: number[] = [];
  for (const batch of batches) revisions.push(await store.commit(batch));
  return revisions;
}

async function sortedClosureLinksOf(...roots: TaggedObject[]): Promise<string[]> {
  const closures = await Promise.all(roots.map((root) => Closure.readFrom(root)));
  return [...new Set(closures.flatMap(({ blobs }) => [...blobs.keys()]))].sort();
}

const revisionOfBlobIn = (backend: BlobsBackend, blob: Blob) =>
  runOn(backend.connection, blobsAtRevision(Number.MAX_SAFE_INTEGER)).find(({ link }) => link === blob.link)?.revision;

describe("a store given roots one batch after another", () => {
  it("is at the next revision for each batch that gives a root it lacks, though it holds every blob of the batch", async () => {
    const { backend, store } = sides();
    const revisions = await commitEach(store, [{ roots: [outer] }, { roots: [inner] }, { roots: [inner] }]);
    expect(revisions).toEqual([1, 2, 2]);
    expect(await sortedRootsIn(backend, 1)).toEqual([outer.link]);
    expect(await sortedRootsIn(backend, 2)).toEqual([outer.link, inner.link].sort());
    expect(await sortedLinksIn(backend, 1)).toEqual(await sortedClosureLinksOf(outer));
    expect(await sortedLinksIn(backend, 2)).toEqual(await sortedClosureLinksOf(outer));
    expect(revisionOfBlobIn(backend, inner)).toBe(1);
  });

  it("gives at an earlier snapshot the blobs under a root, whatever is made a root after", async () => {
    const { store } = sides();
    await commitEach(store, [{ roots: [outer] }, { roots: [inner] }]);
    const earliest = await store.snapshotAt(1);
    const read = await earliest.readObject(outer.link);
    expect(await sortedClosureLinksOf(read)).toEqual(await sortedClosureLinksOf(outer));
  });
});

describe("a store given a batch", () => {
  it("keeps a root once, however often the batch gives it", async () => {
    const { backend, store } = sides();
    expect(await store.commit({ roots: [inner, inner] })).toBe(1);
    expect(await sortedRootsIn(backend)).toEqual([inner.link]);
  });

  it("keeps no root of a batch where one of them links to a blob that neither it reads nor the store holds", async () => {
    const { backend, store } = sides();
    const unread = new TaggedObject(outer, new ExtendedScope(noBlobs, [pointerSchema, schemaRoot]));
    await expect(store.commit({ roots: [inner, unread] })).rejects.toThrow(RefusedBatch);
    expect(await backend.revision()).toBe(0);
    expect(await sortedRootsIn(backend)).toEqual([]);
    expect(await sortedLinksIn(backend, Number.MAX_SAFE_INTEGER)).toEqual([]);
  });
});
