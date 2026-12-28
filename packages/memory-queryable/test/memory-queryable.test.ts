import { type Blob, decodeBlob, encodeObject, schemaRoot, type TaggedObject } from "@estoc/object";
import { blobType, type InputReads, inputOf, roots, rowType } from "@estoc/query";
import { integer, link, schema } from "@estoc/schema";
import { BlobsBackend, type SqliteStore, Store } from "@estoc/store";
import { runOn, sql } from "@estoc/store/sqlite";
import { describe, expect, it } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import { describeRowsReadOf } from "../../query/test/rows-read.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { MemoryQueryable, MemoryReads } from "../src/index.ts";

describeRowsReadOf((store, functions) => new MemoryQueryable(store, functions));

const pointer = schema("Pointer", { to: link() });
const card = schema("Card", { at: integer() });
const pointerTo = (linked: Blob) => encodeObject(pointer, { to: linked });

const plain = decodeBlob(new TextEncoder().encode("plain"));
const inner = pointerTo(plain);
const outer = pointerTo(inner);
const apart = encodeObject(card, { at: 2 });

async function storeGiven(...given: readonly TaggedObject[]): Promise<SqliteStore> {
  const store = new Store(new BlobsBackend(memoryDatabase()));
  await store.commit({ roots: given });
  return store;
}

const readsOf = async (store: SqliteStore): Promise<InputReads> =>
  new MemoryQueryable(store).readsAt(await store.snapshot());

describe("the roots of a snapshot, read as the input of a query", () => {
  it.for([
    ["a root", outer],
    ["a plain blob in the closure of a root", plain],
    ["the schema of schemas", schemaRoot],
  ] as const)("are read of no store that has lost %s", async ([, lost]) => {
    const store = await storeGiven(outer);
    runOn(store.connection, sql`DELETE FROM blobs WHERE link = ${lost.link}`);
    await expect((await readsOf(store)).bind(roots).readRoots()).rejects.toMatchObject({
      name: "AbsentBlob",
      link: lost.link,
    });
  });
});

describe("a query that reads its input as more than the roots of a snapshot are told to be", () => {
  const cardsGiven = inputOf(rowType(card));
  const refusal = "a query is given an input of members that are not of a type it reads its input as";

  it("is refused, whether the snapshot holds a root or none", async () => {
    for (const store of [await storeGiven(), await storeGiven(apart), await storeGiven(outer)]) {
      const reads = await readsOf(store);
      expect(() => reads.bind(cardsGiven)).toThrow(refusal);
      expect(() => reads.bind(cardsGiven.linkRows())).toThrow(refusal);
      expect(() => reads.bind(inputOf(blobType).union(cardsGiven))).toThrow(refusal);
    }
  });

  it("is read of what another query gives of that snapshot, where those members are of that type", async () => {
    const reads = await readsOf(await storeGiven(apart, outer));
    const readsOfCards = new MemoryReads(reads.bind(roots.rowsOf(card)));
    expect((await readRows(readsOfCards, cardsGiven)).map((row) => row.link)).toEqual([apart.link]);
  });
});

describe("a queryable in memory", () => {
  it("reads no snapshot of another store than its own", async () => {
    const [store, another] = [await storeGiven(outer), await storeGiven(outer)];
    const snapshotOfAnother = await another.snapshot();
    expect(() => new MemoryQueryable(store).readsAt(snapshotOfAnother)).toThrow(
      "the snapshot is of another store than the one this queryable reads",
    );
  });
});
