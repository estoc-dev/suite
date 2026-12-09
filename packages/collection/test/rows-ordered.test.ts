import { type EncodedObject, encodeObject } from "@estoc/object";
import { integer, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { runOn, sql } from "@estoc/store/sqlite";
import { describe, expect, expectTypeOf, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  CollectionQueryable,
  heldBlobs,
  type OrderedRowData,
  rowsInOrderOf,
  type UniformCollection,
} from "../src/index.ts";
import { functionsMade, indexOverRows } from "./objects.ts";

const shop = schema("Shop", { name: string(), count: integer() });
const shops = heldBlobs.rowsOf(shop);
type Shop = { readonly name: string; readonly count: number };

const written = ["d", "a", "e", "b", "c"].map((name, count) => encodeObject(shop, { name, count }));

async function queryableHolding(objects: readonly EncodedObject[], backend = new BlobsBackend(memoryDatabase())) {
  const queryable = new CollectionQueryable(new Store(backend), functionsMade());
  await queryable.store.commit({
    roots: objects.map(({ link }) => link),
    blobs: [...objects.map(({ bytes }) => bytes), ...shop.blobs],
  });
  return queryable;
}

const namesOf = (rows: readonly EncodedObject<Shop>[]) => rows.map(({ data }) => data.name);

describe("the rows of a collection put in order", () => {
  it("are ordered rows, which the types say link to the rows put in order", () => {
    const ordered = shops.orderedBy("name");
    expectTypeOf(ordered).toEqualTypeOf<UniformCollection<OrderedRowData<Shop>>>();
    expectTypeOf(() => rowsInOrderOf(ordered)).returns.resolves.toEqualTypeOf<EncodedObject<Shop>[]>();
    // @ts-expect-error: a row of Shop holds a string under `name`, and a range is of a field that holds an integer.
    expect(() => shops.rowsWithin("name", 0, 1)).toThrow("a row of Shop may hold no integer under name");
  });

  it("are read as the rows they link to, in the order of their indexes, whatever order they come in", async () => {
    const queryable = await queryableHolding(written);
    const bound = shops.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    expect(namesOf(await rowsInOrderOf(bound.orderedBy("name")))).toEqual(["a", "b", "c", "d", "e"]);
    expect(namesOf(await rowsInOrderOf(bound.orderedBy("count")))).toEqual(["d", "a", "e", "b", "c"]);
    expect(namesOf(await rowsInOrderOf(bound.rowsWithin("count", 1, 4).orderedBy("name")))).toEqual(["a", "b", "e"]);
  });

  it("are worked out of a range of indexes for the rows of that range alone", async () => {
    const backend = new BlobsBackend(memoryDatabase());
    const queryable = await queryableHolding(written, backend);
    const ordered = shops.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy("name");
    const orderedRowCount = () =>
      runOn(backend.connection, sql`SELECT count(*) AS orderedRowCount FROM kept.row_values WHERE field = 'index'`)[0]
        ?.orderedRowCount;

    expect(namesOf(await rowsInOrderOf(ordered.rowsWithin("index", 1, 3)))).toEqual(["b", "c"]);
    expect(orderedRowCount()).toBe(2);
    expect(namesOf(await rowsInOrderOf(ordered.rowsWithin("index", 2, 4)))).toEqual(["c", "d"]);
    expect(orderedRowCount()).toBe(3);
    expect(namesOf(await rowsInOrderOf(ordered))).toEqual(["a", "b", "c", "d", "e"]);
    expect(orderedRowCount()).toBe(5);
  });

  it("are those of rows that a function gives, and of rows in order again by their indexes", async () => {
    const named = schema("Named", { name: string() });
    const names = indexOverRows(shops, named, ({ data }) => [{ name: data.name.toUpperCase() }]);
    const queryable = await queryableHolding(written);
    const snapshot = queryable.collectionOf(await queryable.store.snapshot());

    const inOrder = await rowsInOrderOf(names.boundTo(snapshot).orderedBy("name"));
    expect(inOrder.map(({ data }) => data.name)).toEqual(["A", "B", "C", "D", "E"]);
    const again = await rowsInOrderOf(shops.boundTo(snapshot).orderedBy("name").orderedBy("index"));
    expect(again.map(({ data }) => data.index)).toEqual([0, 1, 2, 3, 4]);
  });

  it("are not read as the rows they link to where they are a union of two orders, which tells no rows there", async () => {
    const queryable = await queryableHolding(written);
    const bound = shops.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    const united = bound.orderedBy("name").union(bound.orderedBy("count"));
    await expect(rowsInOrderOf(united)).rejects.toThrow("nothing tells which rows these ordered rows are of");
  });
});
