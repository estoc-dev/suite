import { MemoryQueryable } from "@estoc/memory-queryable";
import { type Blob, encodeObject } from "@estoc/object";
import { heldBlobs, type Queryable, roots } from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, type SqliteStore, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it } from "vitest";
import { linksIn } from "../../query/test/links-read.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { RecordStore, recordOf } from "../src/index.ts";
import { statementLinksAt, statementLinksIn } from "./statements-read.ts";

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

const queryables: readonly (readonly [string, (store: SqliteStore) => Queryable])[] = [
  ["memory", (store) => new MemoryQueryable(store)],
  ["tables", (store) => new TableQueryable(store, memoryDatabase())],
];

describe.each(queryables)("the statements of a RecordStore, read of %s", (_, queryableOf) => {
  it("are the roots it was given, each once, where the snapshot has their Records as its roots", async () => {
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

  it("leave out what a statement links to and was not given as a root itself", async () => {
    const { store, queryable } = sides(queryableOf);
    const statement = encodeTaken(alice, 1);
    await store.commit({ roots: [statement] });
    expect(await statementLinksIn(queryable)).toEqual([statement.link]);
  });

  it("hold an object from the revision that gave it as a root, however early the store held it", async () => {
    const { store, queryable } = sides(queryableOf);
    const statement = encodeTaken(alice, 1);
    const earlier = await store.commit({ roots: [statement] });
    const later = await store.commit({ roots: [alice] });
    expect(await statementLinksAt(queryable, earlier)).toEqual([statement.link]);
    expect(await statementLinksAt(queryable, later)).toEqual([statement.link, alice.link].sort());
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
