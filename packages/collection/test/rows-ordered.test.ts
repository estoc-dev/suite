import { type EncodedObject, encodeObject, LinkValue } from "@estoc/object";
import { ascending, descending, type OrderingField, orderedRowSchema } from "@estoc/query";
import { any, array, boolean, bytes, integer, link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, type SqliteStore, Store } from "@estoc/store";
import { runOn, sql } from "@estoc/store/sqlite";
import { describe, expect, expectTypeOf, it } from "vitest";
import { heldRowsInOrder, toHere, toThere } from "../../query/test/rows-held.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  CollectionQueryable,
  heldBlobs,
  type OrderedRowData,
  type Source,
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
    const ordered = shops.orderedBy(ascending("name"));
    expectTypeOf(ordered).toEqualTypeOf<UniformCollection<OrderedRowData<Shop>>>();
    expectTypeOf((source: Source) => source.rowsInOrderOf(ordered)).returns.resolves.toEqualTypeOf<
      EncodedObject<Shop>[]
    >();
    // @ts-expect-error: a row of Shop holds a string under `name`, and a range is of a field that holds an integer.
    expect(() => shops.rowsWithin("name", 0, 1)).toThrow("a row of Shop may hold no integer under name");
  });

  it("are read as the rows they link to, in the order of their indexes, whatever order they come in", async () => {
    const queryable = await queryableHolding(written);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    expect(namesOf(await snapshot.rowsInOrderOf(shops.orderedBy(ascending("name"))))).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
    ]);
    expect(namesOf(await snapshot.rowsInOrderOf(shops.orderedBy(ascending("count"))))).toEqual([
      "d",
      "a",
      "e",
      "b",
      "c",
    ]);
    expect(namesOf(await snapshot.rowsInOrderOf(shops.rowsWithin("count", 1, 4).orderedBy(ascending("name"))))).toEqual(
      ["a", "b", "e"],
    );
  });

  it("are worked out of a range of indexes for the rows of that range alone", async () => {
    const backend = new BlobsBackend(memoryDatabase());
    const queryable = await queryableHolding(written, backend);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    const ordered = shops.orderedBy(ascending("name"));
    const orderedRowCount = () =>
      runOn(backend.connection, sql`SELECT count(*) AS orderedRowCount FROM kept.row_values WHERE field = 'index'`)[0]
        ?.orderedRowCount;

    expect(namesOf(await snapshot.rowsInOrderOf(ordered.rowsWithin("index", 1, 3)))).toEqual(["b", "c"]);
    expect(orderedRowCount()).toBe(2);
    expect(namesOf(await snapshot.rowsInOrderOf(ordered.rowsWithin("index", 2, 4)))).toEqual(["c", "d"]);
    expect(orderedRowCount()).toBe(3);
    expect(namesOf(await snapshot.rowsInOrderOf(ordered))).toEqual(["a", "b", "c", "d", "e"]);
    expect(orderedRowCount()).toBe(5);
  });

  it("hold a row at one index whichever range of the order it is read in", async () => {
    const queryable = await queryableHolding(written);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    const ordered = shops.orderedBy(ascending("name"));
    const third = encodeObject(shop, { name: "c", count: 4 });
    const atThird = encodeObject(orderedRowSchema, { index: 2, row: new LinkValue(third.link) });

    for (const rows of [ordered.rowsWithin("index", 1, 3), ordered.rowsWithin("index", 2, 4), ordered])
      expect(await snapshot.membersOf(rows)).toContain(atThird.link);
    expect(await snapshot.membersOf(ordered.rowsWithin("index", 0, 4).rowsWithin("index", 2, 3))).toEqual([
      atThird.link,
    ]);
  });

  it("are those of rows that a function gives, and of rows in order again by their indexes", async () => {
    const named = schema("Named", { name: string() });
    const names = indexOverRows(shops, named, ({ data }) => [{ name: data.name.toUpperCase() }]);
    const queryable = await queryableHolding(written);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());

    const inOrder = await snapshot.rowsInOrderOf(names.orderedBy(ascending("name")));
    expect(inOrder.map(({ data }) => data.name)).toEqual(["A", "B", "C", "D", "E"]);
    const again = await snapshot.rowsInOrderOf(shops.orderedBy(ascending("name")).orderedBy(ascending("index")));
    expect(again.map(({ data }) => data.index)).toEqual([0, 1, 2, 3, 4]);
  });

  it("are not read as the rows they link to where they are a union of two orders", async () => {
    const queryable = await queryableHolding(written);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    const united = shops.orderedBy(ascending("name")).union(shops.orderedBy(ascending("count")));
    await expect(snapshot.rowsInOrderOf(united)).rejects.toThrow("rows of Ordered Row are not those of one ordering");
  });

  it("are not read as the rows they link to where they are the items of an array, as an index is the place of an item in one array alone", async () => {
    const tour = schema("Tour", { stops: array(link()) });
    const toured = encodeObject(tour, { stops: written.slice(0, 2).map(({ link }) => new LinkValue(link)) });
    const queryable = await queryableHolding(written);
    await queryable.store.commit({ roots: [toured.link], blobs: [toured.bytes, ...tour.blobs] });
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    const stops = heldBlobs.rowsOf(tour).itemsAt("stops");
    for (const items of [stops, stops.rowsWithin("index", 0, 1)])
      await expect(snapshot.rowsInOrderOf(items)).rejects.toThrow("rows of Item are not those of one ordering");
  });
});

const queryableOn = (store: SqliteStore) => new CollectionQueryable(store);

describe("the rows a collection queryable puts in order", () => {
  it("go by an integer in the order of the numbers, those below zero first", async () => {
    const held = schema("Held", { value: integer() });
    const [least, greatest] = [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER];
    const values = [-24, greatest, 24, -1, least, 0, greatest - 1, -2, 1];
    const rows = await heldRowsInOrder(
      queryableOn,
      held,
      values.map((value) => ({ value })),
      ascending("value"),
    );
    expect(rows.map(({ data }) => data.value)).toEqual([least, -24, -2, -1, 0, 1, 24, greatest - 1, greatest]);
  });

  it("go by a string in the order of its code points, one that another begins with first", async () => {
    const held = schema("Held", { value: string() });
    const values = ["alice", "\u{1F600}", "Bob", "Al", "Zoë", "￿", "Bobby", "", "Alice"];
    const withU0000 = ["a\u0000b", "a", "a\u0000", "\u0000", "draft", "﻿draft", "﻿"];
    const written = [...values, ...withU0000].map((value) => ({ value }));
    const rows = await heldRowsInOrder(queryableOn, held, written, ascending("value"));
    expect(rows.map(({ data }) => data.value)).toEqual([
      "",
      "\u0000",
      "Al",
      "Alice",
      "Bob",
      "Bobby",
      "Zoë",
      "a",
      "a\u0000",
      "a\u0000b",
      "alice",
      "draft",
      "﻿",
      "﻿draft",
      "￿",
      "\u{1F600}",
    ]);
  });

  it("go by bytes one byte after another, those that others begin with first", async () => {
    const held = schema("Held", { value: bytes() });
    const values = [Uint8Array.of(1, 1), Uint8Array.of(1), Uint8Array.of(2), Uint8Array.of()];
    const rows = await heldRowsInOrder(
      queryableOn,
      held,
      values.map((value) => ({ value })),
      ascending("value"),
    );
    expect(rows.map(({ data }) => data.value)).toEqual([
      Uint8Array.of(),
      Uint8Array.of(1),
      Uint8Array.of(1, 1),
      Uint8Array.of(2),
    ]);
  });

  it("go by a boolean with false first, and by a link in the order of its string", async () => {
    const answered = schema("Answered", { value: boolean() });
    const answers = await heldRowsInOrder(
      queryableOn,
      answered,
      [{ value: true }, { value: false }],
      ascending("value"),
    );
    expect(answers.map(({ data }) => data.value)).toEqual([false, true]);

    const pointed = schema("Pointed", { value: link() });
    const pointers = await heldRowsInOrder(
      queryableOn,
      pointed,
      [{ value: toThere }, { value: toHere }],
      ascending("value"),
    );
    expect(pointers.map(({ data }) => data.value.link)).toEqual([toHere.link, toThere.link].toSorted());
  });

  it("go first where they hold nothing under a field, last where it is descending, and by a field asked after it where they hold the same", async () => {
    const ranked = schema("Ranked", { rank: optional(integer()), at: integer() });
    const [absent, low, high, alsoHigh] = [{ at: 4 }, { at: 3, rank: 1 }, { at: 1, rank: 2 }, { at: 5, rank: 2 }];
    const written = [low, alsoHigh, absent, high];
    const dataBy = async (...by: readonly OrderingField<"rank" | "at">[]) =>
      (await heldRowsInOrder(queryableOn, ranked, written, ...by)).map(({ data }) => data);

    expect(await dataBy(ascending("rank"), ascending("at"))).toEqual([absent, low, high, alsoHigh]);
    expect(await dataBy(descending("rank"), ascending("at"))).toEqual([high, alsoHigh, low, absent]);
    expect(await dataBy(descending("rank"), descending("at"))).toEqual([alsoHigh, high, low, absent]);
    expect(await dataBy(ascending("rank"), descending("at"))).toEqual([absent, low, alsoHigh, high]);
  });

  it("go under a field that holds a value of any type by integers, then strings, then the rest in the order of the bytes each is written to", async () => {
    const tagged = schema("Tagged", { tag: optional(any()) });
    const tags = [true, "b", 3, [1], toHere, "", Uint8Array.of(1), -1, { a: 1 }, "10", false, toHere.link];
    const rows = await heldRowsInOrder(queryableOn, tagged, [{}, ...tags.map((tag) => ({ tag }))], ascending("tag"));
    expect(rows.map(({ data }) => data.tag)).toEqual([
      undefined,
      -1,
      3,
      "",
      "10",
      "b",
      toHere.link,
      Uint8Array.of(1),
      [1],
      { a: 1 },
      toHere,
      false,
      true,
    ]);
  });
});
