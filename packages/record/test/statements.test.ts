import { MemoryQueryable } from "@estoc/memory-queryable";
import { type Blob, encodeObject, type Link, Reference } from "@estoc/object";
import { committedBlobs, heldBlobs, type Queryable, QueryableSnapshot, roots } from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, type SqliteStore, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it } from "vitest";
import { linksIn } from "../../query/test/links-read.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { RecordStore, recordedStatements, recordOf, statements } from "../src/index.ts";

const cardSchema = schema("Card", { name: string() });
const takenSchema = schema("Taken", { card: link(), at: integer() });
const card = (name: string) => encodeObject(cardSchema, { name });
const encodeTaken = (takenCard: Blob, timestamp: number) =>
  encodeObject(takenSchema, { card: Reference.fromBlob(takenCard), at: timestamp });

const [alice, bob] = [card("Alice"), card("Bob")];

function sides(queryableOf: (store: SqliteStore) => Queryable) {
  const wrappedStore = new Store(new BlobsBackend(memoryDatabase()));
  const store = new RecordStore(wrappedStore);
  return { wrappedStore, store, queryable: queryableOf(store) };
}

const recordedIn = async (queryable: Queryable, revision?: number) => {
  const { store } = queryable;
  const snapshot = revision === undefined ? await store.snapshot() : await store.snapshotAt(revision);
  const rows = await readRows(new QueryableSnapshot(queryable, snapshot), recordedStatements);
  return new Map(rows.map(({ data }) => [data.root.link, data.revision]));
};

const committedIn = async (queryable: Queryable) => {
  const rows = await readRows(new QueryableSnapshot(queryable, await queryable.store.snapshot()), committedBlobs);
  return new Map(rows.map(({ data }) => [data.blob.link, data.revision]));
};

const queryables: readonly (readonly [string, (store: SqliteStore) => Queryable])[] = [
  ["memory", (store) => new MemoryQueryable(store)],
  ["tables", (store) => new TableQueryable(store, memoryDatabase())],
];

describe.each(queryables)("the recorded statements of a RecordStore, read of %s", (_, queryableOf) => {
  it("are the roots it was given and not their Records, each beside the revision that first gave it", async () => {
    const { store, queryable } = sides(queryableOf);
    const earlier = await store.commit({ roots: [alice] });
    const later = await store.commit({ roots: [bob, alice] });
    expect(await recordedIn(queryable)).toEqual(
      new Map([
        [alice.link, earlier],
        [bob.link, later],
      ]),
    );
    expect(await recordedIn(queryable, earlier)).toEqual(new Map([[alice.link, earlier]]));
    expect(await recordedIn(queryable, 0)).toEqual(new Map());
  });

  it("hold none of what a statement reads", async () => {
    const { store, queryable } = sides(queryableOf);
    const taken = encodeTaken(alice, 1);
    const revision = await store.commit({ roots: [taken] });
    expect(await recordedIn(queryable)).toEqual(new Map([[taken.link, revision]]));
  });

  it("hold an object from the revision that gave it as a root, however early the store held it", async () => {
    const { store, queryable } = sides(queryableOf);
    const earlier = await store.commit({ roots: [encodeTaken(alice, 1)] });
    const later = await store.commit({ roots: [alice] });
    expect((await recordedIn(queryable, earlier)).has(alice.link)).toBe(false);
    expect((await recordedIn(queryable)).get(alice.link)).toBe(later);
  });

  it("hold none of a root that the store it wraps was given itself and that is no Record", async () => {
    const { wrappedStore, queryable } = sides(queryableOf);
    await wrappedStore.commit({ roots: [alice] });
    expect(await recordedIn(queryable)).toEqual(new Map());
  });

  it("link to the statements, which are no roots of the snapshot", async () => {
    const { store, queryable } = sides(queryableOf);
    await store.commit({ roots: [alice, bob] });
    expect(await linksIn(queryable, statements)).toEqual([alice.link, bob.link].sort());
    expect(await linksIn(queryable, roots)).toEqual([recordOf(alice).link, recordOf(bob).link].sort());
  });
});

describe.each(queryables)("the blobs held by a RecordStore, read of %s", (_, queryableOf) => {
  it("are those of the store it wraps, the Records among them and what no statement reaches", async () => {
    const { wrappedStore, store, queryable } = sides(queryableOf);
    await wrappedStore.commit({ roots: [alice] });
    await store.commit({ roots: [bob] });
    const held = await linksIn(queryable, heldBlobs);
    expect(held).toEqual(expect.arrayContaining([alice.link, bob.link, recordOf(bob).link]));
    expect([...(await committedIn(queryable)).keys()].sort()).toEqual(held);
  });

  it("are committed from the revision that first reached each, which is earlier than the one that recorded a statement held before", async () => {
    const { store, queryable } = sides(queryableOf);
    const taken = encodeTaken(bob, 1);
    const earlier = await store.commit({ roots: [taken] });
    const later = await store.commit({ roots: [bob] });
    expect(await recordedIn(queryable)).toEqual(
      new Map<Link<unknown>, number>([
        [taken.link, earlier],
        [bob.link, later],
      ]),
    );
    const committed = await committedIn(queryable);
    expect(committed.get(bob.link)).toBe(earlier);
    expect(committed.get(recordOf(taken).link)).toBe(earlier);
    expect(committed.get(recordOf(bob).link)).toBe(later);
  });
});

describe("the recorded statements, read of the store that a RecordStore wraps", () => {
  it("are those read of the RecordStore", async () => {
    const { wrappedStore, store } = sides((recordStore) => new MemoryQueryable(recordStore));
    const revision = await store.commit({ roots: [alice] });
    expect(await recordedIn(new MemoryQueryable(wrappedStore))).toEqual(new Map([[alice.link, revision]]));
  });
});
