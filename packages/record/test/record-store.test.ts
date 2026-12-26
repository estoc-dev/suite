import {
  BareLink,
  type Blob,
  Closure,
  DecodedObject,
  decodeBlob,
  ExtendedScope,
  encodeObject,
  type Link,
  ObjectValue,
  objectFormat,
  Reference,
  type SchemaObject,
  type Scope,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, RefusedBatch, Store } from "@estoc/store";
import { runOn } from "@estoc/store/sqlite";
import { describe, expect, it } from "vitest";
import { sortedLinksIn, sortedRootsIn } from "../../store/test/blobs-backend.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { isRecord, RecordStore, recordOf, recordSchema } from "../src/index.ts";

const noBlobs: Scope = { get: async () => undefined };

const cardSchema = schema("Card", { name: string() });
const takenSchema = schema("Taken", { card: link(), at: integer() });
const shownSchema = schema("Shown", { card: link() });
const card = (name: string) => encodeObject(cardSchema, { name });
const encodeTaken = (takenCard: Blob, timestamp: number) =>
  encodeObject(takenSchema, { card: Reference.fromBlob(takenCard), at: timestamp });
const shown = (shownCard: Blob) => encodeObject(shownSchema, { card: Reference.fromBlob(shownCard) });
const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));
const scopeOf = (...blobs: Blob[]) => new ExtendedScope(noBlobs, blobs);
/** why: written of links alone and read of the blobs given, so that an object links to what it does not read. */
const objectReading = (objectSchema: SchemaObject, data: ValueMap, ...blobs: Blob[]) =>
  new TaggedObject(new DecodedObject(objectFormat.encode(new ObjectValue(objectSchema.link, data))), scopeOf(...blobs));
const shownReading = (shownCard: Link<unknown>, ...blobs: Blob[]) =>
  objectReading(shownSchema, { card: new BareLink(shownCard) }, shownSchema, schemaRoot, ...blobs);

function sides() {
  const backend = new BlobsBackend(memoryDatabase());
  const wrappedStore = new Store(backend);
  return { backend, wrappedStore, store: new RecordStore(wrappedStore) };
}

const closureAt = async (store: Store, link: Link<unknown>) =>
  Closure.readFrom(await (await store.snapshot()).readObject(link));

async function sortedClosureLinksOf(...roots: TaggedObject[]): Promise<string[]> {
  const closures = await Promise.all(roots.map((root) => Closure.readFrom(root)));
  return [...new Set(closures.flatMap(({ blobs }) => [...blobs.keys()]))].sort();
}

describe("isRecord", () => {
  it("holds of an object of the Record schema, and of no other blob", () => {
    const alice = card("Alice");
    expect(isRecord(recordOf(alice))).toBe(true);
    expect(isRecord(new DecodedObject(recordOf(alice).bytes))).toBe(true);
    expect([alice, recordSchema, utf8("a blob")].map(isRecord)).toEqual([false, false, false]);
  });
});

describe("a RecordStore that a batch is committed to", () => {
  const [alice, bob] = [card("Alice"), card("Bob")];
  const statement = encodeTaken(alice, 1);

  it("keeps the closure of a root, and no other blob that the root reads", async () => {
    const { backend, store } = sides();
    const stray = utf8("not in the closure");
    const read = new TaggedObject(statement, scopeOf(alice, cardSchema, takenSchema, schemaRoot, stray));
    await store.commit({ roots: [read] });
    expect(await backend.has(alice.link)).toBe(true);
    expect(await backend.has(takenSchema.link)).toBe(true);
    expect(await backend.has(stray.link)).toBe(false);
  });

  it("gives the store that it wraps the Record of each root as a root, and not the root", async () => {
    const { backend, store } = sides();
    expect(await store.commit({ roots: [statement, bob] })).toBe(1);
    expect(await sortedRootsIn(backend)).toEqual([recordOf(statement).link, recordOf(bob).link].sort());
  });

  it("holds the Record of a root with the closure of the root", async () => {
    const { store } = sides();
    await store.commit({ roots: [statement] });
    const record = recordOf(statement);
    expect(await store.get(record.link)).toMatchObject({ bytes: record.bytes });
    expect([...(await closureAt(store, record.link)).blobs.keys()]).toEqual(
      expect.arrayContaining([statement.link, alice.link, takenSchema.link, cardSchema.link, recordSchema.link]),
    );
  });

  it("puts the roots of a batch at once", async () => {
    let puts = 0;
    const backend = new (class extends BlobsBackend {
      override put(...given: Parameters<BlobsBackend["put"]>): Promise<number> {
        puts += 1;
        return super.put(...given);
      }
    })(memoryDatabase());
    const store = new RecordStore(new Store(backend));
    await store.commit({ roots: [bob, statement] });
    expect(puts).toBe(1);
    expect(await backend.has(recordOf(bob).link)).toBe(true);
    expect(await backend.has(recordOf(statement).link)).toBe(true);
  });

  it("holds one Record of a root, however often the root is given", async () => {
    const { backend, store } = sides();
    await store.commit({ roots: [statement, statement] });
    const heldRevision = await backend.revision();
    expect(await store.commit({ roots: [statement] })).toBe(heldRevision);
    expect(await sortedRootsIn(backend)).toEqual([recordOf(statement).link]);
  });

  it("is at the next revision where a root is first given, though it holds every blob of the root", async () => {
    const { backend, wrappedStore, store } = sides();
    const holder = shown(statement);
    expect(await wrappedStore.commit({ roots: [holder] })).toBe(1);
    expect(await store.commit({ roots: [statement] })).toBe(2);
    expect(await sortedRootsIn(backend, 2)).toEqual([holder.link, recordOf(statement).link].sort());
    expect(await sortedLinksIn(backend, 1)).toEqual(await sortedClosureLinksOf(holder));
    expect(await sortedLinksIn(backend, 2)).toEqual(await sortedClosureLinksOf(holder, recordOf(statement)));
  });

  it("holds the Record of a root from the revision the root is first given at, however early it held the root", async () => {
    const { wrappedStore, store } = sides();
    await wrappedStore.commit({ roots: [alice, bob] });
    const revisionOfBob = await store.commit({ roots: [bob] });
    const revisionOfAlice = await store.commit({ roots: [alice] });
    expect(await store.commit({ roots: [bob] })).toBe(revisionOfAlice);
    const atBob = await store.snapshotAt(revisionOfBob);
    expect(await atBob.get(recordOf(bob).link)).toBeDefined();
    expect(await atBob.get(recordOf(alice).link)).toBeUndefined();
    expect(await (await store.snapshotAt(revisionOfAlice)).get(recordOf(alice).link)).toBeDefined();
  });

  it("records the Record schema as any root", async () => {
    const { backend, store } = sides();
    await store.commit({ roots: [recordSchema] });
    expect(await backend.has(recordOf(recordSchema).link)).toBe(true);
  });

  it("keeps none of a batch where a root links to a blob that neither it reads nor the store holds", async () => {
    const { backend, store } = sides();
    const unread = new TaggedObject(statement, scopeOf(takenSchema, schemaRoot));
    const refusal = store.commit({ roots: [bob, unread] });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(
      `${statement.link} links to ${alice.link}, which it does not read and the store does not hold`,
    );
    expect(await backend.revision()).toBe(0);
  });
});

describe("a RecordStore that a batch reaching a Record is committed to", () => {
  const alice = card("Alice");
  const record = recordOf(alice);
  const refusal = `${record.link} is a Record, which the store makes of a root and is not given`;

  it("keeps none of a batch whose root is a Record that the store lacks", async () => {
    const { backend, store } = sides();
    const commit = store.commit({ roots: [alice, record] });
    await expect(commit).rejects.toThrow(RefusedBatch);
    await expect(commit).rejects.toThrow(refusal);
    expect(await backend.revision()).toBe(0);
  });

  it("keeps none of a batch whose root reads a Record that the store lacks, though the batch gives the root that the Record is of", async () => {
    const { backend, store } = sides();
    await expect(store.commit({ roots: [alice, shown(record)] })).rejects.toThrow(refusal);
    expect(await backend.revision()).toBe(0);
  });

  it("keeps none of a root that links to a Record which neither it reads nor the store holds", async () => {
    const { store } = sides();
    const unread = shownReading(record.link);
    await expect(store.commit({ roots: [unread] })).rejects.toThrow(
      `${unread.link} links to ${record.link}, which it does not read and the store does not hold`,
    );
  });

  it("records a root that reads a Record which the store holds", async () => {
    const { backend, store } = sides();
    await store.commit({ roots: [alice] });
    await store.commit({ roots: [shown(record)] });
    expect(await sortedRootsIn(backend)).toEqual([record.link, recordOf(shown(record)).link].sort());
  });

  it("makes no root of a Record that the store it wraps holds, where the Record is given as a root", async () => {
    const { backend, wrappedStore, store } = sides();
    await wrappedStore.commit({ roots: [shown(record)] });
    await store.commit({ roots: [record] });
    expect(await sortedRootsIn(backend)).toEqual([shown(record).link, recordOf(record).link].sort());
  });
});

describe("a RecordStore", () => {
  it("gives the blobs of the store it wraps, and the revisions of that store", async () => {
    const { wrappedStore, store } = sides();
    const alice = card("Alice");
    await wrappedStore.commit({ roots: [alice] });
    expect(await store.get(alice.link)).toMatchObject({ bytes: alice.bytes });
    expect((await store.snapshot()).revision).toBe(1);
    expect(await (await store.snapshotAt(0)).get(alice.link)).toBeUndefined();
    expect(store.connection).toBe(wrappedStore.connection);
  });
});

describe("the roots of a RecordStore", () => {
  const [alice, bob] = [card("Alice"), card("Bob")];
  const revisionsOfRootsAt = (store: RecordStore, revision: number) =>
    new Map(runOn(store.connection, store.rootsAtRevision(revision)).map((root) => [root.link, root.revision]));

  it("are the roots it was given and not their Records, each from the revision that first gave it", async () => {
    const { store } = sides();
    const earlier = await store.commit({ roots: [alice] });
    const later = await store.commit({ roots: [bob, alice] });
    expect(revisionsOfRootsAt(store, later)).toEqual(
      new Map([
        [alice.link, earlier],
        [bob.link, later],
      ]),
    );
    expect(revisionsOfRootsAt(store, earlier)).toEqual(new Map([[alice.link, earlier]]));
    expect(revisionsOfRootsAt(store, 0)).toEqual(new Map());
  });

  it("hold none of what a root reads", async () => {
    const { store } = sides();
    const taken = encodeTaken(alice, 1);
    const revision = await store.commit({ roots: [taken] });
    expect(revisionsOfRootsAt(store, revision)).toEqual(new Map([[taken.link, revision]]));
  });

  it("hold an object from the revision that gave it as a root, however early the store held it", async () => {
    const { store } = sides();
    const earlier = await store.commit({ roots: [encodeTaken(alice, 1)] });
    const later = await store.commit({ roots: [alice] });
    expect(revisionsOfRootsAt(store, earlier).has(alice.link)).toBe(false);
    expect(revisionsOfRootsAt(store, later).get(alice.link)).toBe(later);
  });

  it("hold none of a root that the store it wraps was given itself and that is no Record", async () => {
    const { wrappedStore, store } = sides();
    const revision = await wrappedStore.commit({ roots: [alice] });
    expect(revisionsOfRootsAt(store, revision)).toEqual(new Map());
  });
});

describe("a snapshot of a RecordStore", () => {
  const alice = card("Alice");
  const record = recordOf(alice);
  const refusal = `${record.link} is a Record, which the store makes of a root and is not given`;

  it("is of the RecordStore, and not of the store that it wraps", async () => {
    const { wrappedStore, store } = sides();
    const snapshot = await store.snapshot();
    expect(snapshot.isOf(store)).toBe(true);
    expect(snapshot.isOf(wrappedStore)).toBe(false);
  });

  it("reads the roots the store was given and not their Records, each beside the revision that first gave it", async () => {
    const { wrappedStore, store } = sides();
    const bob = card("Bob");
    await wrappedStore.commit({ roots: [card("Carol")] });
    const earlier = await store.commit({ roots: [alice] });
    const later = await store.commit({ roots: [bob, alice] });
    const rootOfAlice = { link: alice.link, revision: earlier };
    expect(await (await store.snapshotAt(earlier)).readRoots()).toEqual([rootOfAlice]);
    expect(await (await store.snapshot()).readRoots()).toEqual(
      expect.arrayContaining([rootOfAlice, { link: bob.link, revision: later }]),
    );
    expect(await (await store.snapshot()).readRoots()).toHaveLength(2);
  });

  it("reads the blobs that the store held at its revision", async () => {
    const { store } = sides();
    await store.commit({ roots: [alice] });
    const snapshot = await store.snapshot();
    await store.commit({ roots: [card("Bob")] });
    expect((await snapshot.readObject(alice.link)).link).toBe(alice.link);
    expect((await snapshot.readBlob(cardSchema.link)).link).toBe(cardSchema.link);
    expect(await snapshot.get(card("Bob").link)).toBeUndefined();
  });

  it("reads the unheld blobs of a root, and refuses those of a root that is or reads a Record which it lacks", async () => {
    const { store } = sides();
    const snapshot = await store.snapshot();
    expect((await snapshot.readUnheldBlobs(alice)).map((blob) => blob.link)).toEqual(
      expect.arrayContaining([alice.link, cardSchema.link]),
    );
    await expect(snapshot.readUnheldBlobs(record)).rejects.toThrow(refusal);
    await expect(snapshot.readUnheldBlobs(shown(record))).rejects.toThrow(refusal);
  });

  it("reads the unheld blobs of a root that reads a Record which it holds", async () => {
    const { store } = sides();
    await store.commit({ roots: [alice] });
    const blobs = await (await store.snapshot()).readUnheldBlobs(shown(record));
    expect(blobs.map((blob) => blob.link)).toEqual(expect.arrayContaining([shown(record).link, shownSchema.link]));
  });
});
