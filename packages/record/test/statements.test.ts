import { MemoryQueryable } from "@estoc/memory-queryable";
import { type Blob, encodeObject, type Link } from "@estoc/object";
import { heldBlobs, type Queryable, QueryableSnapshot, roots } from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, type SqliteStore, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it } from "vitest";
import { linksIn } from "../../query/test/links-read.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { RecordStore, recordOf, statements } from "../src/index.ts";
import { statementLinksIn } from "./statements-read.ts";

const cardSchema = schema("Card", { name: string() });
const takenSchema = schema("Taken", { card: link(), at: integer() });
const card = (name: string) => encodeObject(cardSchema, { name });
const encodeTaken = (takenCard: Blob, timestamp: number) =>
  encodeObject(takenSchema, { card: takenCard, at: timestamp });

const [alice, bob] = [card("Alice"), card("Bob")];

function sides(queryableOf: (store: SqliteStore) => Queryable) {
  const wrappedStore = new Store(new BlobsBackend(memoryDatabase()));
  const store = new RecordStore(wrappedStore);
  return { wrappedStore, store, queryable: queryableOf(store) };
}

async function statementLinksAt(queryable: Queryable, revision: number): Promise<Link<unknown>[]> {
  const snapshot = new QueryableSnapshot(queryable, await queryable.store.snapshotAt(revision));
  return (await readRows(snapshot, statements.linkRows())).map(({ data }) => data.link.link).sort();
}

const queryables: readonly (readonly [string, (store: SqliteStore) => Queryable])[] = [
  ["memory", (store) => new MemoryQueryable(store)],
  ["tables", (store) => new TableQueryable(store, memoryDatabase())],
];

describe.each(queryables)("the statements of a RecordStore, read of %s", (_, queryableOf) => {
  it("are the roots it was given, which are no roots of the snapshot, and not their Records, which are", async () => {
    const { store, queryable } = sides(queryableOf);
    await store.commit({ roots: [alice] });
    await store.commit({ roots: [bob, alice] });
    expect(await statementLinksIn(queryable)).toEqual([alice.link, bob.link].sort());
    expect(await linksIn(queryable, roots)).toEqual([recordOf(alice).link, recordOf(bob).link].sort());
  });

  it("are, at an earlier revision, those it was given by then", async () => {
    const { store, queryable } = sides(queryableOf);
    const earlier = await store.commit({ roots: [alice] });
    const later = await store.commit({ roots: [bob] });
    expect(await statementLinksAt(queryable, later)).toEqual([alice.link, bob.link].sort());
    expect(await statementLinksAt(queryable, earlier)).toEqual([alice.link]);
    expect(await statementLinksAt(queryable, 0)).toEqual([]);
  });

  it("hold none of what a statement reads", async () => {
    const { store, queryable } = sides(queryableOf);
    const taken = encodeTaken(alice, 1);
    await store.commit({ roots: [taken] });
    expect(await statementLinksIn(queryable)).toEqual([taken.link]);
  });

  it("hold an object from the revision that gave it as a root, however early the store held it", async () => {
    const { store, queryable } = sides(queryableOf);
    const taken = encodeTaken(alice, 1);
    const earlier = await store.commit({ roots: [taken] });
    const later = await store.commit({ roots: [alice] });
    expect(await statementLinksAt(queryable, earlier)).toEqual([taken.link]);
    expect(await statementLinksAt(queryable, later)).toEqual([taken.link, alice.link].sort());
  });

  it("hold none of a root that the store it wraps was given itself and that is no Record", async () => {
    const { wrappedStore, queryable } = sides(queryableOf);
    await wrappedStore.commit({ roots: [alice] });
    expect(await statementLinksIn(queryable)).toEqual([]);
  });
});

describe.each(queryables)("the blobs held by a RecordStore, read of %s", (_, queryableOf) => {
  it("are those of the store it wraps, the Records among them and what no statement reaches", async () => {
    const { wrappedStore, store, queryable } = sides(queryableOf);
    await wrappedStore.commit({ roots: [alice] });
    await store.commit({ roots: [bob] });
    expect(await linksIn(queryable, heldBlobs)).toEqual(
      expect.arrayContaining([alice.link, bob.link, recordOf(bob).link]),
    );
  });
});

describe("the statements, read of the store that a RecordStore wraps", () => {
  it("are those read of the RecordStore", async () => {
    const { wrappedStore, store } = sides((recordStore) => new MemoryQueryable(recordStore));
    await store.commit({ roots: [alice] });
    expect(await statementLinksIn(new MemoryQueryable(wrappedStore))).toEqual([alice.link]);
  });
});
