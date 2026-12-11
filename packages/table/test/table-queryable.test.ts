import { type EncodedObject, encodeObject, LinkValue, linkOf, readObjectFitting, type ValueMap } from "@estoc/object";
import {
  ascending,
  FunctionTable,
  heldBlobs,
  heldObjects,
  NamedFunction,
  type Rows,
  recordedStatements,
  rowsInOrderOf,
} from "@estoc/query";
import { array, type DataOf, integer, link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, recordSchema, type SqliteStore, Store } from "@estoc/store";
import { quoted, runOn, sql } from "@estoc/store/sqlite";
import { describe, expect, it, vi } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { TableQueryable } from "../src/index.ts";

const card = schema("Card", { at: integer(), to: link(), name: string() });
const cards = heldBlobs.rowsOf(card);
const other = schema("Other", { at: integer() });
const cardLink = schema("Card Link", { card: link<Card>() });

type Card = EncodedObject<DataOf<typeof card>>;

const here = new TextEncoder().encode("here");

const cardOf = (data: Partial<DataOf<typeof card>>): Card =>
  encodeObject(card, { at: 0, to: new LinkValue(linkOf(here)), name: "", ...data });

const newStore = (): SqliteStore => new Store(new BlobsBackend(memoryDatabase()));

const blobsWith = (written: readonly EncodedObject[]) => [
  ...written.map(({ bytes }) => bytes),
  here,
  ...card.blobs,
  ...other.blobs,
];

const hold = (store: Store, ...written: readonly EncodedObject[]) =>
  store.commit({ roots: written.map(({ link }) => link), blobs: blobsWith(written) });

const record = (store: Store, ...written: readonly EncodedObject[]) =>
  store.commit({ statements: written.map(({ link }) => link), blobs: blobsWith(written) });

const tablesKeptOn = ({ connection }: SqliteStore) =>
  runOn(connection, sql`SELECT name FROM tables.sqlite_schema WHERE type = 'table' AND name <> 'filled'`).map(
    ({ name }) => name as string,
  );

const varied: readonly Card[] = [cardOf({ at: 300 }), cardOf({ at: 5 }), cardOf({ at: 23 })];

describe("the rows a table queryable reads", () => {
  it("are refused where the file holds under a field another value than the blob does", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await hold(store, cardOf({ at: 5 }));
    const snapshot = await store.snapshot();
    await queryable.rowsOf(snapshot, cards);
    const [table] = tablesKeptOn(store) as [string];
    runOn(store.connection, sql`UPDATE tables.${quoted(table)} SET "at" = ${6}`);
    await expect(queryable.rowsOf(snapshot, cards)).rejects.toThrow("is another blob");
  });

  it("are refused of a schema with two fields named alike but for the case of ASCII letters, and no table is made", async () => {
    const cased = schema("Cased", { value: integer(), VALUE: integer() });
    const store = newStore();
    const queryable = new TableQueryable(store);
    const snapshot = await store.snapshot();
    const refusal = "Cased has the fields VALUE and value, which are one column of a table";
    const linked = heldBlobs.rowsOf(recordSchema).linksAt("object").rowsOf(cased);
    const taken = cards.rowsTaking(cased).field("value", "at").field("VALUE", "at").rows();

    for (const rows of [heldBlobs.rowsOf(cased), linked, taken, taken.rowsWhere("value", 1)]) {
      await expect(queryable.rowsOf(snapshot, rows)).rejects.toThrow(refusal);
      await expect(queryable.rowCountOf(snapshot, rows)).rejects.toThrow(refusal);
    }
    const linkedByCased = heldBlobs.rowsOf(cased).rowsTaking(schema("Count", { count: integer() }));
    await expect(queryable.rowCountOf(snapshot, linkedByCased.field("count", "value").rows())).rejects.toThrow(refusal);
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are refused of a schema with a field named from an underscore, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const snapshot = await store.snapshot();

    for (const fieldName of ["_source", "_place", "_group0", "_"]) {
      const named = schema("Named", { bucket: string(), at: integer(), [fieldName]: integer() });
      const refusal = `Named has the field ${fieldName}, and tables keep the columns named from an underscore`;
      const firstOfEachBucket = heldBlobs
        .rowsOf(named)
        .groupedBy("bucket")
        .rowsOfEachGroup((group) => group.orderedBy(ascending("at")).rowsWithin("index", 0, 1));
      const taken = cards.rowsTaking(named).field("bucket", "name").field("at", "at").field(fieldName, "at").rows();

      for (const rows of [heldBlobs.rowsOf(named), taken]) {
        await expect(queryable.rowsOf(snapshot, rows)).rejects.toThrow(refusal);
        await expect(queryable.rowCountOf(snapshot, rows)).rejects.toThrow(refusal);
      }
      await expect(queryable.rowsOf(snapshot, firstOfEachBucket)).rejects.toThrow(refusal);
      await expect(queryable.rowCountOf(snapshot, firstOfEachBucket)).rejects.toThrow(refusal);
    }
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are refused where they read the rows a function gives as objects, and no table is made", async () => {
    const cardsOfBlob = new NamedFunction(crypto.randomUUID(), "cards", card, () => []);
    const given = heldBlobs.rowsOfFunction(cardsOfBlob);
    const store = newStore();
    const queryable = new TableQueryable(store, new FunctionTable([cardsOfBlob]));
    const snapshot = await store.snapshot();

    const refused: readonly (readonly [Rows<ValueMap>, string])[] = [
      [cards.union(given), "a union of Card puts objects together with rows taken of others"],
      [cards.rowsJoinedAt("to", given), "rows are joined at a link to rows of Card that are no objects"],
      [given.rowsTaking(cardLink).link("card").rows(), "the link is taken of rows of Card that are no objects"],
    ];
    for (const [rows, refusal] of refused) {
      await expect(queryable.rowsOf(snapshot, rows)).rejects.toThrow(refusal);
      await expect(queryable.rowCountOf(snapshot, rows)).rejects.toThrow(refusal);
    }
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are refused where they tell the schema each blob names, or any rows they read do, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const snapshot = await store.snapshot();
    const refusal = "rows of Held Object tell the schema that each blob names, and tables read no such rows";

    const reading: readonly Rows<ValueMap>[] = [
      heldObjects,
      heldObjects.rowsWhere("schema", new LinkValue(card.link)),
      heldObjects.linksAt("object").rowsOf(card),
      cards.rowsJoinedAt("to", heldObjects),
      heldObjects.rowsJoinedAtLinksOf("object", heldBlobs),
    ];
    for (const rows of reading) {
      await expect(queryable.rowsOf(snapshot, rows)).rejects.toThrow(refusal);
      await expect(queryable.rowCountOf(snapshot, rows)).rejects.toThrow(refusal);
    }
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are refused of a union that puts objects together with rows taken of others, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const snapshot = await store.snapshot();
    const refusal = "a union of Other puts objects together with rows taken of others, which tables do not read";
    const taken = cards.rowsTaking(other).field("at", "at").rows();
    const mixed = heldBlobs.rowsOf(other).union(taken);

    for (const rows of [mixed, mixed.rowsWhere("at", 1), mixed.union(taken)]) {
      await expect(queryable.rowsOf(snapshot, rows)).rejects.toThrow(refusal);
      await expect(queryable.rowCountOf(snapshot, rows)).rejects.toThrow(refusal);
    }
    expect(tablesKeptOn(store)).toEqual([]);
  });

  const pointer = schema("Pointer", { to: link() });
  const pointers = cards.rowsTaking(pointer).field("to", "to").rows();
  const linkedPointer = schema("Linked Pointer", { pointer: link() });

  it("are refused where they take the link of rows that are taken of others or joined, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const snapshot = await store.snapshot();
    const ofTaken = pointers.rowsTaking(linkedPointer).link("pointer").rows();
    const ofEntries = cards.rowsJoinedAt("to", cards).rowsTaking(linkedPointer).link("pointer").rows();

    for (const [rows, title] of [
      [ofTaken, "Pointer"],
      [ofTaken.rowsWhere("pointer", new LinkValue(card.link)), "Pointer"],
      [ofEntries, "Entry"],
    ] as const) {
      const refusal = `the link is taken of rows of ${title} that are no objects, which tables do not read`;
      await expect(queryable.rowsOf(snapshot, rows)).rejects.toThrow(refusal);
      await expect(queryable.rowCountOf(snapshot, rows)).rejects.toThrow(refusal);
    }
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are refused where rows are joined at a link to rows that are taken of others, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const snapshot = await store.snapshot();
    const refusal = "rows are joined at a link to rows of Pointer that are no objects, which tables do not read";
    const joined = cards.rowsJoinedAt("to", pointers);
    await expect(queryable.rowsOf(snapshot, joined)).rejects.toThrow(refusal);
    await expect(queryable.rowCountOf(snapshot, joined)).rejects.toThrow(refusal);
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are refused where they read the link that an entry holds of a row that is no object, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const snapshot = await store.snapshot();
    const refusal = "a row of Entry holds under left the link of a row that is no object, which tables do not read";
    const ofTaken = pointers.rowsJoinedAt("to", cards);

    await expect(queryable.rowsOf(snapshot, ofTaken)).rejects.toThrow(refusal);
    const reading: readonly Rows<ValueMap>[] = [
      ofTaken.rowsWhere("left", new LinkValue(card.link)),
      ofTaken.linksAt("left").rowsOf(card),
      ofTaken.rowsTaking(pointer).field("to", "left").rows(),
      ofTaken.union(ofTaken),
      ofTaken.rowsJoinedAt("left", cards),
    ];
    for (const rows of reading) {
      await expect(queryable.rowsOf(snapshot, rows)).rejects.toThrow(refusal);
      await expect(queryable.rowCountOf(snapshot, rows)).rejects.toThrow(refusal);
    }
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are read of such entries where the link of that row is not: counted, and by the row on the other side", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const [first, second] = [cardOf({ at: 1 }), cardOf({ at: 2 })];
    const [toFirst, toSecond] = [
      cardOf({ at: 3, to: new LinkValue(first.link) }),
      cardOf({ at: 4, to: new LinkValue(second.link) }),
    ];
    await hold(store, first, second, toFirst, toSecond);
    const snapshot = await store.snapshot();
    const ofTaken = pointers.rowsJoinedAt("to", cards);
    const moment = schema("Moment", { at: integer() });

    expect(await queryable.rowCountOf(snapshot, ofTaken)).toBe(2);
    expect(await queryable.rowCountOf(snapshot, ofTaken.rowsWhere("right", new LinkValue(second.link)))).toBe(1);
    const reached = await rowsInOrderOf(
      queryable,
      snapshot,
      ofTaken.linksAt("right").rowsOf(card).orderedBy(ascending("at")),
    );
    expect(reached.map(({ link }) => link)).toEqual([first.link, second.link]);
    const moments = ofTaken.rowsTaking(moment).fieldAt("at", "right", "at").rows();
    expect((await queryable.rowsOf(snapshot, moments)).map(({ data }) => data.at).toSorted()).toEqual([1, 2]);
  });
});

describe("the rows joined where fields hold the same that a table queryable reads", () => {
  const pointer = schema("Pointer", { to: link() });
  const pointers = cards.rowsTaking(pointer).field("to", "to").rows();
  const named = schema("Named", { name: string() });

  it("are refused where they read the link that an entry holds of a row that is no object, on either side and of either kind, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const snapshot = await store.snapshot();
    const leftTaken = pointers.rowsJoinedWhere(cards).same("to", "to").rows();
    const rightTaken = cards.rowsLeftJoinedWhere(pointers).same("to", "to").rows();
    const side = schema("Side", { side: optional(link()) });
    const refusalOf = (title: string, name: string) =>
      `a row of ${title} holds under ${name} the link of a row that is no object, which tables do not read`;
    const reading: readonly (readonly [refusal: string, rows: Rows<ValueMap>])[] = [
      [refusalOf("Entry", "left"), leftTaken.rowsWhere("left", new LinkValue(card.link))],
      [refusalOf("Entry", "left"), leftTaken.rowsTaking(side).field("side", "left").rows()],
      [refusalOf("Entry", "left"), leftTaken.union(leftTaken)],
      [refusalOf("Entry", "left"), leftTaken.rowsAtMost("right", "left")],
      [refusalOf("Left Joined Entry", "right"), rightTaken.rowsWhere("right", new LinkValue(card.link))],
      [refusalOf("Left Joined Entry", "right"), rightTaken.rowsLacking("right")],
      [refusalOf("Left Joined Entry", "right"), rightTaken.rowsTaking(side).field("side", "right").rows()],
      [refusalOf("Left Joined Entry", "right"), rightTaken.union(rightTaken)],
    ];

    await expect(queryable.rowsOf(snapshot, leftTaken)).rejects.toThrow(refusalOf("Entry", "left"));
    await expect(queryable.rowsOf(snapshot, rightTaken)).rejects.toThrow(refusalOf("Left Joined Entry", "right"));
    for (const [refusal, rows] of reading) {
      await expect(queryable.rowsOf(snapshot, rows)).rejects.toThrow(refusal);
      await expect(queryable.rowCountOf(snapshot, rows)).rejects.toThrow(refusal);
    }
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are read of such entries where the link of that row is not: counted, and by the fields of the row on either side", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const [first, second] = [cardOf({ at: 1, name: "a" }), cardOf({ at: 2, name: "b", to: new LinkValue(card.link) })];
    await hold(store, first, second);
    const snapshot = await store.snapshot();
    const ofTaken = pointers.rowsJoinedWhere(cards).same("to", "to").rows();

    expect(await queryable.rowCountOf(snapshot, ofTaken)).toBe(2);
    expect(await queryable.rowCountOf(snapshot, ofTaken.rowsWhere("right", new LinkValue(second.link)))).toBe(1);
    expect(await queryable.rowCountOf(snapshot, ofTaken.rowsAtMost("right", "right"))).toBe(2);
    const names = ofTaken.rowsTaking(named).fieldAt("name", "right", "name").rows();
    expect((await queryable.rowsOf(snapshot, names)).map(({ data }) => data.name).toSorted()).toEqual(["a", "b"]);
  });

  it("are refused, where each row on the left gives an entry, of a row on the left that reads none of a group the rows on the right are of, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const snapshot = await store.snapshot();
    const refusal =
      "entries of Left Joined Entry are given of each row on the left, which reads none of a group that the rows on the right are of, and tables do not read those";
    const ofEach = cards
      .groupedBy("to")
      .rowsOfEachGroup((group) => cards.rowsLeftJoinedWhere(group).same("at", "at").rows());
    const ofInnerGroups = cards
      .groupedBy("to")
      .rowsOfEachGroup((group) =>
        group.groupedBy("name").rowsOfEachGroup((inner) => group.rowsLeftJoinedWhere(inner).same("at", "at").rows()),
      );

    for (const rows of [ofEach, ofInnerGroups]) {
      await expect(queryable.rowsOf(snapshot, rows)).rejects.toThrow(refusal);
      await expect(queryable.rowCountOf(snapshot, rows)).rejects.toThrow(refusal);
    }
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are read, where an entry is given of the rows that hold the same alone, of a row on the left that reads none of a group the rows on the right are of", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const [here1, there1, there2] = [
      cardOf({ at: 1 }),
      cardOf({ at: 1, to: new LinkValue(card.link) }),
      cardOf({ at: 2, to: new LinkValue(card.link) }),
    ];
    await hold(store, here1, there1, there2);
    const ofEach = cards
      .groupedBy("to")
      .rowsOfEachGroup((group) => cards.rowsJoinedWhere(group).same("at", "at").rows());
    expect(await queryable.rowCountOf(await store.snapshot(), ofEach)).toBe(5);
  });
});

describe("the rows given of each group that a table queryable reads", () => {
  it("are refused where a union puts rows of a group together with rows that read none of it, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const snapshot = await store.snapshot();
    const refusal =
      "a union of Card puts rows of a group together with rows that read none of it, which tables do not read";
    const mixed = cards.groupedBy("to").rowsOfEachGroup((group) => group.union(cards.rowsWhere("at", 5)));

    for (const rows of [mixed, mixed.rowsWhere("at", 5)]) {
      await expect(queryable.rowsOf(snapshot, rows)).rejects.toThrow(refusal);
      await expect(queryable.rowCountOf(snapshot, rows)).rejects.toThrow(refusal);
    }
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are refused where they read none of the group, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const snapshot = await store.snapshot();
    const refusal = "rows of Other are given of each group of Card and read none of it, which tables do not read";
    const others = cards.groupedBy("to").rowsOfEachGroup(() => heldBlobs.rowsOf(other));

    await expect(queryable.rowsOf(snapshot, others)).rejects.toThrow(refusal);
    await expect(queryable.rowCountOf(snapshot, others)).rejects.toThrow(refusal);
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are read where a row of a group is joined to rows that read none of it", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const [first, second] = [cardOf({ at: 1 }), cardOf({ at: 2 })];
    const linking = [first, second].map(({ link }, at) => cardOf({ at: 10 + at, to: new LinkValue(link) }));
    await hold(store, first, second, ...linking);
    const joined = cards.groupedBy("at").rowsOfEachGroup((group) => group.rowsJoinedAt("to", cards));
    expect(await queryable.rowCountOf(await store.snapshot(), joined)).toBe(2);
  });
});

describe("the ordered rows a table queryable reads", () => {
  const pointer = schema("Pointer", { to: link() });
  const pointers = cards.rowsTaking(pointer).field("to", "to").rows();
  const pointerAtIndex = schema("Pointer At Index", { index: integer(), to: link() });

  it("are refused where they hold the link of a row that is no object, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const snapshot = await store.snapshot();
    const refusal =
      "a row of Ordered Row holds under row the link of a row that is no object, which tables do not read";
    const ordered = pointers.orderedBy(ascending("to"));

    await expect(queryable.rowsOf(snapshot, ordered)).rejects.toThrow(refusal);
    await expect(queryable.rowsOf(snapshot, ordered.rowsWithin("index", 0, 1))).rejects.toThrow(refusal);
    await expect(rowsInOrderOf(queryable, snapshot, ordered)).rejects.toThrow(refusal);
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are read of such rows where that link is not: counted, and by the fields of the row each is of", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const [first, second] = [cardOf({ at: 1 }), cardOf({ at: 2 })];
    await hold(store, first, second, cardOf({ at: 3, to: new LinkValue(first.link) }));
    const snapshot = await store.snapshot();
    const ordered = pointers.orderedBy(ascending("to"));
    const taken = ordered.rowsTaking(pointerAtIndex).field("index", "index").fieldAt("to", "row", "to").rows();

    expect(await queryable.rowCountOf(snapshot, ordered)).toBe(2);
    expect(await queryable.rowCountOf(snapshot, ordered.rowsWithin("index", 1, 9))).toBe(1);
    expect((await queryable.rowsOf(snapshot, taken)).map(({ data }) => [data.index, data.to.link]).toSorted()).toEqual(
      [first.link, linkOf(here)].toSorted().map((to, index) => [index, to]),
    );
  });

  it("are refused of entries that hold the link of a row that is no object, which they would go by", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const refusal = "a row of Entry holds under left the link of a row that is no object, which tables do not read";
    const ordered = pointers.rowsJoinedAt("to", cards).orderedBy(ascending("right"));
    await expect(queryable.rowCountOf(await store.snapshot(), ordered)).rejects.toThrow(refusal);
    expect(tablesKeptOn(store)).toEqual([]);
  });
});

describe("the items a table queryable reads", () => {
  const route = schema("Route", { stops: array(link()) });
  const stopsTaken = heldBlobs
    .rowsOf(route)
    .rowsTaking(schema("Stops", { stops: array(link()) }))
    .field("stops", "stops")
    .rows();

  it("are refused where they hold the link of a row that is no object, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const snapshot = await store.snapshot();
    const refusal = "a row of Item holds under row the link of a row that is no object, which tables do not read";
    const items = stopsTaken.itemsAt("stops");

    await expect(queryable.rowsOf(snapshot, items)).rejects.toThrow(refusal);
    await expect(queryable.rowsOf(snapshot, items.rowsWhere("index", 0))).rejects.toThrow(refusal);
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are counted where that link is not read", async () => {
    const store = newStore();
    const toHere = new LinkValue(linkOf(here));
    const written = [encodeObject(route, { stops: [toHere, toHere] }), encodeObject(route, { stops: [] })];
    await store.commit({
      roots: written.map(({ link }) => link),
      blobs: [...written.map(({ bytes }) => bytes), here, ...route.blobs],
    });
    const items = stopsTaken.itemsAt("stops");
    expect(await new TableQueryable(store).rowCountOf(await store.snapshot(), items)).toBe(2);
  });
});

describe("a table", () => {
  it("is made as it is first read, and not as rows are declared or as an object of its schema is written", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await hold(store, ...varied, encodeObject(other, { at: 1 }));
    heldBlobs.rowsOf(other);
    expect(tablesKeptOn(store)).toEqual([]);
    await queryable.rowsOf(await store.snapshot(), cards);
    expect(tablesKeptOn(store)).toHaveLength(1);
  });

  it("is one for rows declared again of the same schema", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await hold(store, ...varied);
    const snapshot = await store.snapshot();
    const rows = await rowsInOrderOf(queryable, snapshot, cards.orderedBy(ascending("at")));
    expect(await rowsInOrderOf(queryable, snapshot, heldBlobs.rowsOf(card).orderedBy(ascending("at")))).toEqual(rows);
    expect(tablesKeptOn(store)).toHaveLength(1);
  });

  it("is made for each schema read, also where rows are taken of those that others link to", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await record(store, ...varied);
    const moment = schema("Moment", { at: integer() });
    const moments = heldBlobs.rowsOf(recordSchema).linksAt("object").rowsOf(card).rowsTaking(moment);
    await queryable.rowsOf(await store.snapshot(), moments.field("at", "at").rows());
    expect(tablesKeptOn(store)).toHaveLength(2);
  });

  it("is made for the schema of each of the rows in a union", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    await hold(store, ...varied, encodeObject(other, { at: 5 }));
    const moment = schema("Moment", { at: integer() });
    const moments = cards
      .rowsTaking(moment)
      .field("at", "at")
      .rows()
      .union(heldBlobs.rowsOf(other).rowsTaking(moment).field("at", "at").rows());
    expect(await queryable.rowCountOf(await store.snapshot(), moments)).toBe(varied.length);
    expect(tablesKeptOn(store)).toHaveLength(2);
  });

  it("is filled with the blobs written since it was last filled, each read once, and with none on a snapshot it holds", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const [first, second, third] = varied as [Card, Card, Card];
    const blobsRead = vi.spyOn(store, "get");
    const countReadBy = async (read: () => Promise<unknown>) => {
      blobsRead.mockClear();
      await read();
      return blobsRead.mock.calls.length;
    };

    const early = await store.snapshotAt(await hold(store, first));
    const blobCount = await hold(store, second);
    const middle = await store.snapshotAt(blobCount);
    expect(await countReadBy(() => queryable.rowsOf(middle, cards))).toBe(blobCount);
    expect(await countReadBy(() => queryable.rowsOf(middle, cards.orderedBy(ascending("at"))))).toBe(0);
    expect(await countReadBy(() => queryable.rowsOf(early, cards))).toBe(0);

    const late = await store.snapshotAt(await hold(store, third));
    expect(await countReadBy(() => queryable.rowsOf(late, cards))).toBe(late.blobCount - blobCount);
    expect(await countReadBy(() => queryable.rowsOf(late, heldBlobs.rowsOf(other)))).toBe(late.blobCount);
  });
});

describe("the table of the rows a function gives", () => {
  const momentOf = (at: number) => ({ at });
  const momentsNamed = (name = crypto.randomUUID(), onRun = () => {}) =>
    new NamedFunction(name, "moments", other, async function* ({ link }, reader) {
      onRun();
      const object = await readObjectFitting(reader, link, card);
      if (object !== undefined) yield momentOf(object.data.at);
    });

  it("is made as the rows are first read, and not as they are declared", async () => {
    const store = newStore();
    const moments = momentsNamed();
    const queryable = new TableQueryable(store, new FunctionTable([moments]));
    await hold(store, ...varied);
    const given = heldBlobs.rowsOfFunction(moments);
    expect(tablesKeptOn(store)).toEqual([]);
    expect(await queryable.rowCountOf(await store.snapshot(), given)).toBe(varied.length);
    expect(tablesKeptOn(store)).toHaveLength(1);
  });

  it("is one for each name and schema of the rows, whichever blobs they are given of", async () => {
    const store = newStore();
    const [moments, others] = [momentsNamed(), momentsNamed()];
    const queryable = new TableQueryable(store, new FunctionTable([moments, others]));
    await hold(store, ...varied);
    const snapshot = await store.snapshot();
    const read = [
      [heldBlobs.rowsOfFunction(moments), varied.length],
      [heldBlobs.rowsOfFunction(others), varied.length],
      [recordedStatements.rowsOfFunction(moments), 0],
    ] as const;
    for (const [rows, rowCount] of read) expect(await queryable.rowCountOf(snapshot, rows)).toBe(rowCount);
    expect(tablesKeptOn(store)).toHaveLength(3);
  });

  it("is not made, and the function not run, where the rows are given of the blobs at a link that tables do not read", async () => {
    const store = newStore();
    let runCount = 0;
    const moments = momentsNamed(undefined, () => {
      runCount += 1;
    });
    const queryable = new TableQueryable(store, new FunctionTable([moments]));
    await hold(store, ...varied);
    const snapshot = await store.snapshot();
    const pointers = cards
      .rowsTaking(schema("Pointer", { to: link() }))
      .field("to", "to")
      .rows();
    const given = pointers.orderedBy(ascending("to")).linksAt("row").rowsOfFunction(moments);
    const refusal =
      "a row of Ordered Row holds under row the link of a row that is no object, which tables do not read";

    await expect(queryable.rowsOf(snapshot, given)).rejects.toThrow(refusal);
    await expect(queryable.rowCountOf(snapshot, given)).rejects.toThrow(refusal);
    expect(runCount).toBe(0);
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("is filled with the blobs written since it was last filled, the function run once on each, and with none on a snapshot it holds", async () => {
    const store = newStore();
    let runCount = 0;
    const moments = momentsNamed(undefined, () => {
      runCount += 1;
    });
    const queryable = new TableQueryable(store, new FunctionTable([moments]));
    const given = heldBlobs.rowsOfFunction(moments);
    const [first, second, third] = varied as [Card, Card, Card];
    const countRunBy = async (read: () => Promise<unknown>) => {
      runCount = 0;
      await read();
      return runCount;
    };

    const early = await store.snapshotAt(await hold(store, first));
    const blobCount = await hold(store, second);
    const middle = await store.snapshotAt(blobCount);
    expect(await countRunBy(() => queryable.rowsOf(middle, given))).toBe(blobCount);
    expect(await countRunBy(() => queryable.rowCountOf(middle, given.rowsWhere("at", first.data.at)))).toBe(0);
    expect(await countRunBy(() => queryable.rowCountOf(early, given))).toBe(0);
    expect(await queryable.rowCountOf(early, given)).toBe(1);

    const late = await store.snapshotAt(await hold(store, third));
    expect(await countRunBy(() => queryable.rowsOf(late, given))).toBe(late.blobCount - blobCount);
    expect(await queryable.rowCountOf(late, given)).toBe(3);
  });
});

describe("the table of the links that blobs hold", () => {
  const pointer = schema("Pointer", { to: link() });
  const pointers = heldBlobs.rowsOf(pointer);
  const pointerTo = ({ link }: EncodedObject) => encodeObject(pointer, { to: new LinkValue(link) });
  const holdPointers = (store: Store, ...written: readonly EncodedObject[]) =>
    store.commit({ roots: written.map(({ link }) => link), blobs: [...blobsWith(written), ...pointer.blobs] });

  it("is made as rows joined at the links or at the closure of what they link to are first read, and for no other join", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const [first] = varied as [Card, Card, Card];
    await holdPointers(store, first, pointerTo(first));
    const snapshot = await store.snapshot();
    expect(await queryable.rowCountOf(snapshot, pointers.rowsJoinedAt("to", heldBlobs))).toBe(1);
    expect(tablesKeptOn(store)).toHaveLength(1);
    expect(await queryable.rowCountOf(snapshot, pointers.rowsJoinedAtLinksOf("to", heldBlobs))).toBe(2);
    expect(tablesKeptOn(store)).toHaveLength(2);
    expect(await queryable.rowCountOf(snapshot, pointers.rowsJoinedAtClosureOf("to", cards))).toBe(1);
    expect(tablesKeptOn(store)).toHaveLength(3);
  });

  it("is made of a store that holds no blob, of which no entry is read", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    expect(await queryable.rowsOf(await store.snapshot(), pointers.rowsJoinedAtClosureOf("to", heldBlobs))).toEqual([]);
  });

  it("is filled with the blobs written since it was last filled, each read once, and with none on a snapshot it holds", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const [first, second] = varied as [Card, Card, Card];
    const ofLinks = pointers.rowsJoinedAtLinksOf("to", heldBlobs);
    const early = await store.snapshotAt(await holdPointers(store, first, pointerTo(first)));
    await queryable.rowCountOf(early, pointers);
    const blobsRead = vi.spyOn(store, "get");
    const countReadBy = async (read: () => Promise<unknown>) => {
      blobsRead.mockClear();
      await read();
      return blobsRead.mock.calls.length;
    };

    expect(await countReadBy(() => queryable.rowCountOf(early, ofLinks))).toBe(early.blobCount);
    expect(await countReadBy(() => queryable.rowCountOf(early, pointers.rowsJoinedAtClosureOf("to", heldBlobs)))).toBe(
      0,
    );
    const late = await store.snapshotAt(await holdPointers(store, second, pointerTo(second)));
    await queryable.rowCountOf(late, pointers);
    expect(await countReadBy(() => queryable.rowCountOf(late, ofLinks))).toBe(late.blobCount - early.blobCount);
    expect(await countReadBy(() => queryable.rowCountOf(early, ofLinks))).toBe(0);
    expect(await queryable.rowCountOf(early, ofLinks)).toBe(2);
    expect(await queryable.rowCountOf(late, ofLinks)).toBe(4);
  });
});
