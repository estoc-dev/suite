import { computeCollectionName } from "@estoc/collection";
import { type Blob, decodeBlob, encodeObject, Scope, TaggedObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import { type Batch, BlobsBackend, Store } from "../src/index.ts";
import { runOn } from "../src/sqlite.ts";
import { sortedClosureLinksOf, sortedLinksIn, sortedRootsIn } from "./blobs-backend.ts";
import { memoryDatabase } from "./databases.ts";

const pointerSchema = schema("Pointer", { name: string(), to: link() });
const pointer = (name: string, to: Blob) => encodeObject(pointerSchema, { name, to });

const plain = decodeBlob(new TextEncoder().encode("P"));
const inner = pointer("B", plain);
const outer = pointer("A", inner);

function sides() {
  const backend = new BlobsBackend(memoryDatabase());
  return { backend, store: new Store(backend) };
}

async function commitEach(store: Store, batches: readonly Batch[]): Promise<void> {
  for (const batch of batches) await store.commit(batch);
}

const revisionOfBlobIn = (backend: BlobsBackend, blob: Blob) =>
  runOn(backend.connection, backend.blobsAtRevision(Number.MAX_SAFE_INTEGER)).find(({ link }) => link === blob.link)
    ?.revision;

describe("a store given roots one batch after another", () => {
  it("is at the next revision for each batch that gives a root it lacks, though it holds every blob of the batch", async () => {
    const { backend, store } = sides();
    const revisions: number[] = [];
    for (const root of [outer, inner, inner]) {
      await store.commit({ roots: [root], at: 0 });
      revisions.push(await backend.revision());
    }
    expect(revisions).toEqual([1, 2, 2]);
    expect(await sortedRootsIn(backend, 1)).toEqual([outer.link]);
    expect(await sortedRootsIn(backend, 2)).toEqual([outer.link, inner.link].sort());
    expect(await sortedLinksIn(backend, 1)).toEqual(await sortedClosureLinksOf([outer]));
    expect(await sortedLinksIn(backend, 2)).toEqual(await sortedClosureLinksOf([outer]));
    expect(revisionOfBlobIn(backend, inner)).toBe(1);
  });

  it("gives at an earlier snapshot the blobs under a root, whatever is made a root after", async () => {
    const { store } = sides();
    await commitEach(store, [
      { roots: [outer], at: 0 },
      { roots: [inner], at: 0 },
    ]);
    const earliest = await store.snapshotNamed(computeCollectionName([outer.link]));
    const read = await earliest?.readObject(outer.link);
    assert.exists(read);
    expect(await sortedClosureLinksOf([read])).toEqual(await sortedClosureLinksOf([outer]));
  });
});

describe("a store given a batch", () => {
  it("keeps a root once, however often the batch gives it", async () => {
    const { backend, store } = sides();
    await store.commit({ roots: [inner, inner], at: 0 });
    expect(await backend.revision()).toBe(1);
    expect(await sortedRootsIn(backend)).toEqual([inner.link]);
  });

  it("keeps no root of a batch where one of them fails to read a blob that it links to", async () => {
    const { backend, store } = sides();
    const failure = new Error("the blob is not read");
    const unread = new TaggedObject(
      outer,
      new Scope(() => {
        throw failure;
      }),
    );
    await expect(store.commit({ roots: [pointer("C", plain), unread], at: 0 })).rejects.toBe(failure);
    expect(await backend.revision()).toBe(0);
    expect(await sortedRootsIn(backend)).toEqual([]);
    expect(await sortedLinksIn(backend, Number.MAX_SAFE_INTEGER)).toEqual([]);
  });
});
