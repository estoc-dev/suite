import { Collection, readClosedCollection } from "@estoc/collection";
import { MemoryQueryable, MemoryReads } from "@estoc/memory-queryable";
import {
  type Blob,
  Closure,
  type DataObject,
  type DataWithTargetsOf,
  decodeBlob,
  encodeObject,
  type Link,
  objectFitting,
  type SchemaObject,
  schemaRoot,
} from "@estoc/object";
import {
  ascending,
  blobType,
  committedBlobs,
  committedRootSchema,
  committedRoots,
  descending,
  FunctionTable,
  heldBlobs,
  heldObjects,
  inputOf,
  type JoinedRowSchema,
  type LinkRowSchema,
  NamedFunction,
  type OrderedRowSchema,
  QueryableSnapshot,
  type RowQuery,
  roots,
  rowType,
} from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, type Snapshot, type SqliteStore, Store } from "@estoc/store";
import { quoted, readText, runOn, sql } from "@estoc/store/sqlite";
import { assert, beforeEach, describe, expect, it, vi } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { TableQueryable } from "../src/index.ts";
import { tableOf } from "../src/node-tables.ts";
import { noTable } from "./table-choices.ts";

vi.mock(import("../src/node-tables.ts"), { spy: true });

beforeEach(() => {
  vi.mocked(tableOf).mockImplementation(noTable);
});

const card = schema("Card", { at: integer(), to: link(), name: string() });
const cards = heldBlobs.rowsOf(card);
const other = schema("Other", { at: integer() });

type Card = DataObject<typeof card>;

const here = decodeBlob(new TextEncoder().encode("here"));

const cardOf = (data: Partial<DataWithTargetsOf<typeof card>>): Card =>
  encodeObject(card, { at: 0, to: here, name: "", ...data });

const newStore = (): SqliteStore => new Store(new BlobsBackend(memoryDatabase()));

const hold = (store: SqliteStore, ...writtenObjects: readonly DataObject[]) => store.commit({ roots: writtenObjects });

const tablesKeptOn = ({ connection }: SqliteStore) =>
  runOn(connection, sql`SELECT name FROM tables.sqlite_schema WHERE type = 'table' AND name <> 'filled'`).map(
    ({ name }) => readText(name),
  );

const blobCountAt = (queryable: TableQueryable, snapshot: Snapshot) =>
  queryable.readsAt(snapshot).bind(heldBlobs).readRootCount();

const variedCards = [cardOf({ at: 300 }), cardOf({ at: 5 }), cardOf({ at: 23 })] as const;

const pointer = schema("Pointer", { to: link() });
const pointers = cards.rowsTaking(pointer, (taking) => [taking.field("to", "to")]);
const pointersInOrder = pointers.orderedBy(ascending("to"));
const pointersReadAgainInOrder = pointersInOrder.blobsLinkedAt("row").rowsOf(pointer).orderedBy(ascending("to"));
const otherPointer = schema("Other Pointer", { to: link() });
const otherPointers = cards.rowsTaking(otherPointer, (taking) => [taking.field("to", "to")]);
// why: typed as ordered rows of any schema, as each union below is of ordered rows that link to rows of two schemas.
const rowsOfAnySchemaInOrder: RowQuery<OrderedRowSchema<SchemaObject>> = pointersInOrder;
const pointersOfTwoSchemasInOrder = rowsOfAnySchemaInOrder.union(otherPointers.orderedBy(ascending("to")));
const pointersAndCardsInOrder = rowsOfAnySchemaInOrder.union(cards.orderedBy(ascending("at")));

describe("the rows a table queryable reads", () => {
  it("are refused where the file holds under a field another value than the blob does", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    await hold(store, cardOf({ at: 5 }));
    const snapshot = await store.snapshot();
    await readRows(queryable.readsAt(snapshot), cards);
    const [table] = tablesKeptOn(store);
    assert.exists(table);
    runOn(store.connection, sql`UPDATE tables.${quoted(table)} SET ${quoted('["at"]')} = ${6}`);
    await expect(queryable.readsAt(snapshot).bind(cards).readRoots()).rejects.toThrow("is another object");
  });

  describe("of a schema with fields of any name", () => {
    const fieldNames = [
      ...["_source", "_place", "_input", "_group0", "_", "[object Object]"],
      ...["place", "input", "group0", "true", "", "[]", '["title"]', "title"],
      ...["VALUE", "value", "\\u0056ALUE"],
    ];
    const named = schema("Named", Object.fromEntries(fieldNames.map((name) => [name, integer()])));
    const nameAfter = (name: string) => {
      const next = fieldNames[(fieldNames.indexOf(name) + 1) % fieldNames.length];
      assert.exists(next);
      return next;
    };
    const rowHolding = (numberUnder: (name: string) => number) =>
      encodeObject(named, Object.fromEntries(fieldNames.map((name) => [name, numberUnder(name)])));
    const greatestUnder = (greatest: string) =>
      rowHolding((name) => fieldNames.indexOf(name) + (name === greatest ? 100 : 0));
    const namedObjects = fieldNames.map(greatestUnder);
    const namedRows = heldBlobs.rowsOf(named);
    const linksOf = (rows: readonly DataObject[]) => rows.map(({ link }) => link).sort();

    const readsOf = async (functions?: FunctionTable) => {
      const store = newStore();
      await hold(store, ...namedObjects);
      return new QueryableSnapshot(new TableQueryable(store, memoryDatabase(), functions), await store.snapshot());
    };

    it("are those written", async () => {
      const reads = await readsOf();
      for (const rows of [namedRows, roots.rowsOf(named)]) {
        expect(linksOf(await readRows(reads, rows))).toEqual(linksOf(namedObjects));
        expect(await reads.bind(rows).readRootCount()).toBe(namedObjects.length);
      }
    });

    it("are those a function gives", async () => {
      const copies = new NamedFunction(crypto.randomUUID(), "copies", named, async function* (tagged) {
        const object = objectFitting(tagged, named);
        if (object !== undefined) yield object.data;
      });
      const reads = await readsOf(new FunctionTable([copies]));
      for (const rows of [heldBlobs.rowsOfFunction(copies), roots.rowsOfFunction(copies)])
        expect(linksOf(await readRows(reads, rows))).toEqual(linksOf(namedObjects));
    });

    it("are told apart, put in order and grouped by each field", async () => {
      const reads = await readsOf();
      for (const name of fieldNames) {
        const [greatest, greatestUnderNext] = [greatestUnder(name), greatestUnder(nameAfter(name))];
        const numberOfGreatest = greatest.data[name];
        assert.exists(numberOfGreatest);
        expect(linksOf(await readRows(reads, namedRows.rowsWhere(name, numberOfGreatest)))).toEqual([greatest.link]);
        const [first] = await reads.rowsInOrderOf(namedRows.orderedBy(descending(name)));
        expect(first?.link).toBe(greatest.link);
        const firstOfEachGroup = namedRows
          .groupedBy(name)
          .rowsOfEachGroup((group) => group.orderedBy(descending(nameAfter(name))).rowsWithin("index", 0, 1))
          .blobsLinkedAt("row")
          .rowsOf(named);
        expect(linksOf(await readRows(reads, firstOfEachGroup))).toEqual(linksOf([greatest, greatestUnderNext]));
      }
    });

    it("are taken of other rows, each field of the next, and read again at the links to them", async () => {
      const reads = await readsOf();
      const [firstName, ...otherNames] = fieldNames;
      assert.exists(firstName);
      const expectedLinks = linksOf(
        namedObjects.map(({ data }) =>
          rowHolding((name) => {
            const number = data[nameAfter(name)];
            assert.exists(number);
            return number;
          }),
        ),
      );
      const shiftedRows = namedRows.rowsTaking(named, (taking) => [
        taking.field(firstName, nameAfter(firstName)),
        ...otherNames.map((name) => taking.field(name, nameAfter(name))),
      ]);
      const joinedRows = shiftedRows
        .rowsJoinedWhere(namedRows, (sides) => [sides.same(firstName, nameAfter(firstName))])
        .rowsTaking(named, (taking) => [
          taking.fieldAt(firstName, "left", firstName),
          ...otherNames.map((name) => taking.fieldAt(name, "left", name)),
        ]);
      const rowsReadAgain = shiftedRows.orderedBy(ascending(firstName)).blobsLinkedAt("row").rowsOf(named);
      for (const rows of [shiftedRows, joinedRows, rowsReadAgain])
        expect(linksOf(await readRows(reads, rows))).toEqual(expectedLinks);
    });

    it("are read through a link even when another field is named like the path to a linked field", async () => {
      const reads = await readsOf();
      const linking = schema("Linking", { row: link(), 'row","title': integer(), '["row","title"]': integer() });
      const linkingRows = namedRows
        .orderedBy(ascending("title"))
        .rowsTaking(linking, (taking) => [
          taking.field("row", "row"),
          taking.field('row","title', "index"),
          taking.field('["row","title"]', "index"),
        ]);
      expect(linksOf(await readRows(reads, linkingRows.blobsLinkedAt("row").rowsOf(named)))).toEqual(
        linksOf(namedObjects),
      );
    });
  });

  it("are read where they are joined at the links or at the closure of rows given of others, also where those are read again, are of two schemas or are put together with blobs", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const cardHeld = cardOf({});
    await hold(store, cardHeld);
    const reads = queryable.readsAt(await store.snapshot());
    const [pointerRow, otherPointerRow] = [pointer, otherPointer].map((rowSchema) =>
      encodeObject(rowSchema, { to: here }),
    );
    assert(pointerRow !== undefined && otherPointerRow !== undefined);
    const pairOf = (object: Link<unknown> | undefined, link: Link<unknown>) => `${object} ${link}`;

    for (const [ordered, objectsLinked] of [
      [pointersInOrder, [pointerRow]],
      [pointersReadAgainInOrder, [pointerRow]],
      [pointersOfTwoSchemasInOrder, [pointerRow, otherPointerRow]],
      [pointersAndCardsInOrder, [pointerRow, cardHeld]],
    ] as const) {
      const objectsByRow = new Map<Link<unknown>, Link<unknown>>(
        (await readRows(reads, ordered)).map(({ link, data }) => [link, data.row.link]),
      );
      const pairsJoinedIn = async (joinedRows: RowQuery<JoinedRowSchema>) =>
        (await readRows(reads, joinedRows))
          .map(({ data }) => pairOf(objectsByRow.get(data.left.link), data.right.link))
          .toSorted();
      const pairsOfClosures = objectsLinked.map(async (object) =>
        [...(await Closure.readFrom(object)).blobs.keys()].map((held) => pairOf(object.link, held)),
      );
      expect(await pairsJoinedIn(ordered.rowsJoinedAtLinksOf("row"))).toEqual(
        objectsLinked.flatMap(({ link, links }) => links.map((held) => pairOf(link, held))).toSorted(),
      );
      expect(await pairsJoinedIn(ordered.rowsJoinedAtClosureOf("row"))).toEqual(
        (await Promise.all(pairsOfClosures)).flat().toSorted(),
      );
    }
  });

  it("are those read in memory where they are given of what rows link to, and nothing tells whether those are blobs or rows given of others", async () => {
    const store = newStore();
    await hold(store, ...variedCards);
    const snapshot = await store.snapshot();
    const inMemory = new MemoryQueryable(store).readsAt(snapshot);
    const tables = new TableQueryable(store, memoryDatabase()).readsAt(snapshot);
    const pointing = schema("Pointing", { pointer: link<DataObject<typeof pointer>>() });
    const copiedTwice = pointers
      .rowsTaking(pointing, (taking) => [taking.link("pointer")])
      .orderedBy(ascending("pointer"))
      .rowsTaking(pointing, (taking) => [taking.fieldAt("pointer", "row", "pointer")]);
    const rowCounts: readonly (readonly [RowQuery<SchemaObject>, number])[] = [
      [pointersOfTwoSchemasInOrder.blobsLinkedAt("row").rowsOf(pointer), 1],
      [pointersInOrder.rowsJoinedAtLinksOf("row").blobsLinkedAt("right").rowsOf(pointer), 0],
      [pointersInOrder.rowsJoinedAtClosureOf("row").blobsLinkedAt("right").rowsOf(pointer), 1],
      [pointersAndCardsInOrder.blobsLinkedAt("row").rowsOf(pointer), 1],
      [copiedTwice.blobsLinkedAt("pointer").rowsOf(pointer), 1],
    ];
    for (const [rows, rowCount] of rowCounts) {
      const linksRead = (await readRows(tables, rows)).map((row) => row.link);
      expect(linksRead).toEqual((await readRows(inMemory, rows)).map((row) => row.link));
      expect(linksRead).toHaveLength(rowCount);
      expect(await tables.bind(rows).readRootCount()).toBe(rowCount);
    }
  });

  const givenAgain = pointersInOrder.groupedBy("index").rowsOfEachGroup((group) => group);
  const linkedOfGivenAgain = givenAgain.collectionLinkedAt("row", pointers.memberType);
  const heldAsLinks =
    "rows of Pointer are read of a link that no table holds fields beside, so tables hold them as links alone and read no field of them";

  it("are refused where they read the fields of what rows link to, and no table holds those fields beside the link, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    await hold(store, ...variedCards);
    const snapshot = await store.snapshot();
    const readBack = pointersInOrder.linkRows().collectionLinkedAt("link", pointersInOrder.memberType);
    const takingDestination = (rows: typeof pointersInOrder) =>
      rows.rowsTaking(pointer, (taking) => [taking.fieldAt("to", "row", "to")]);
    const notBesideLink = "whose fields no table holds beside that link, and tables do not read those";
    const refusedReads: readonly (readonly [RowQuery<SchemaObject>, string])[] = [
      [linkedOfGivenAgain.rowsWhere("to", here.link), heldAsLinks],
      [linkedOfGivenAgain.orderedBy(), heldAsLinks],
      [linkedOfGivenAgain.union(pointers).rowsWhere("to", here.link), heldAsLinks],
      [
        takingDestination(givenAgain),
        `rows of Pointer take a field of what rows of Ordered Row link to under row, ${notBesideLink}`,
      ],
      [
        takingDestination(readBack),
        `rows of Pointer take a field of what rows of Ordered Row link to under row, ${notBesideLink}`,
      ],
    ];
    for (const [rows, refusal] of refusedReads) {
      expect(() => queryable.readsAt(snapshot).bind(rows)).toThrow(refusal);
    }
    expect(tablesKeptOn(store)).toEqual([]);
    expect(await queryable.readsAt(snapshot).bind(readBack).readRootCount()).toBe(1);
    expect(await queryable.readsAt(snapshot).bind(takingDestination(pointersInOrder)).readRootCount()).toBe(1);
  });

  it("are read as their links alone where no table holds their fields beside the link they are read of, and with their fields once read as rows of their schema", async () => {
    const store = newStore();
    await hold(store, ...variedCards);
    const reads = new TableQueryable(store, memoryDatabase()).readsAt(await store.snapshot());
    const blobsOfGivenAgain = givenAgain.blobsLinkedAt("row");
    expect(blobsOfGivenAgain.node.object.link).toBe(linkedOfGivenAgain.node.object.link);
    const linksOfGivenAgain = blobsOfGivenAgain.linkRows();
    expect(await reads.bind(linkedOfGivenAgain).readRootCount()).toBe(1);
    expect(await reads.bind(linksOfGivenAgain).readRootCount()).toBe(1);
    expect(await reads.bind(linkedOfGivenAgain.union(pointers)).readRootCount()).toBe(1);
    expect(await reads.bind(linksOfGivenAgain.rowsJoinedAt("link", linkedOfGivenAgain)).readRootCount()).toBe(1);
    expect(() =>
      reads.bind(linksOfGivenAgain.rowsJoinedAt("link", linkedOfGivenAgain.rowsWhere("to", here.link))),
    ).toThrow(heldAsLinks);
    const pointerToHere = encodeObject(pointer, { to: here });
    expect((await readRows(reads, linkedOfGivenAgain)).map((row) => row.link)).toEqual([pointerToHere.link]);
    const withFields = linkedOfGivenAgain.rowsOf(pointer);
    expect((await readRows(reads, withFields.rowsWhere("to", here.link))).map((row) => row.link)).toEqual([
      pointerToHere.link,
    ]);
    expect(
      await reads.bind(linksOfGivenAgain.rowsJoinedAt("link", withFields.rowsWhere("to", here.link))).readRootCount(),
    ).toBe(1);
  });

  it("are read of the input where it is read as what the roots of the store are, and refused where it is read as other rows", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    await hold(store, ...variedCards);
    const reads = queryable.readsAt(await store.snapshot());
    const rootRows = await readRows(reads, committedRoots);
    expect(rootRows.map(({ data }) => data.root.link).toSorted()).toEqual(
      variedCards.map(({ link }) => link).toSorted(),
    );
    expect((await readRows(reads, inputOf(rowType(committedRootSchema)))).map(({ link }) => link).toSorted()).toEqual(
      rootRows.map(({ link }) => link).toSorted(),
    );
    expect(await reads.bind(inputOf(blobType)).readRootCount()).toBe(variedCards.length);
    expect(await reads.bind(inputOf(blobType).linkRows()).readRootCount()).toBe(variedCards.length);
    expect(() => reads.bind(inputOf(cards.memberType))).toThrow(
      "a query is given an input of members that are not of a type it reads its input as",
    );
    expect(tablesKeptOn(store)).toEqual([]);
  });
});

describe("the closed collection of the rows a table queryable reads", () => {
  const there = decodeBlob(new TextEncoder().encode("there"));
  const [near, apart] = [cardOf({ at: 1 }), cardOf({ at: 2, to: there })];
  const distant = cardOf({ at: 2, to: encodeObject(pointer, { to: there }) });
  const nearCards = cards.rowsWhere("at", 1);
  const nearPointers = nearCards.rowsTaking(pointer, (taking) => [taking.field("to", "to")]);
  const pointerToHere = encodeObject(pointer, { to: here });
  const linksOf = (blobs: Iterable<{ readonly link: Link<unknown> }>) =>
    Array.from(blobs, ({ link }) => link).toSorted();

  async function readsOfStoreHolding() {
    const store = newStore();
    await hold(store, near, apart);
    const snapshot = await store.snapshot();
    const queryable = new TableQueryable(store, memoryDatabase());
    return { store, snapshot, queryable, tables: queryable.readsAt(snapshot) };
  }

  type LinksOfLinked = RowQuery<LinkRowSchema<Blob>>;
  const rowsRead: readonly (readonly [
    name: string,
    rows: RowQuery<SchemaObject>,
    rowsAndSchema: readonly Blob[],
    linksOfLinked: LinksOfLinked,
    linksOfLinkedOfRows: LinksOfLinked,
  ])[] = [
    [
      "rows that the store holds",
      nearCards,
      [near, card],
      inputOf(nearCards.memberType).blobsLinkedAt("to").linkRows(),
      nearCards.blobsLinkedAt("to").linkRows(),
    ],
    [
      "rows taken of others, which the store does not hold",
      nearPointers,
      [pointerToHere, pointer],
      inputOf(nearPointers.memberType).blobsLinkedAt("to").linkRows(),
      nearPointers.blobsLinkedAt("to").linkRows(),
    ],
  ];

  it.for(rowsRead)(
    "holds, of %s, the rows, their schema and what they link to, gives each of those for its link, and gives none for the link of another blob that the snapshot holds",
    async ([, rows, rowsAndSchema]) => {
      const { snapshot, tables } = await readsOfStoreHolding();
      const read = tables.bind(rows);
      const blobs = [...rowsAndSchema, here, schemaRoot];
      expect(linksOf(await read.readBlobs())).toEqual(linksOf(blobs));
      for (const { link } of blobs) expect((await read.get(link))?.link).toBe(link);
      for (const { link } of [apart, there]) {
        expect(await read.get(link)).toBeUndefined();
        expect((await snapshot.get(link))?.link).toBe(link);
      }
    },
  );

  it("is refused where a blob that one of its rows links to is lost", async () => {
    const { store, tables } = await readsOfStoreHolding();
    runOn(store.connection, sql`DELETE FROM blobs WHERE link = ${there.link}`);
    await expect(tables.bind(cards).readRoots()).rejects.toMatchObject({
      name: "AbsentBlob",
      link: there.link,
      linkingObject: apart.link,
    });
  });

  async function readsOfStoreLackingBlobOfDistant() {
    const store = newStore();
    await hold(store, near, distant);
    const tables = new TableQueryable(store, memoryDatabase()).readsAt(await store.snapshot());
    runOn(store.connection, sql`DELETE FROM blobs WHERE link = ${there.link}`);
    return tables;
  }

  it("gives its rows where a blob is lost from the closure of an object that one of them links to, and is refused where its blobs are read", async () => {
    const rows = (await readsOfStoreLackingBlobOfDistant()).bind(cards);
    expect(linksOf(await rows.readRoots())).toEqual(linksOf([near, distant]));
    await expect(rows.readBlobs()).rejects.toMatchObject({ name: "AbsentBlob", link: there.link });
  });

  it("is, where a blob is lost from the closure of an object that one of its rows links to, the input of a query read in memory, which is refused only where it reads that row", async () => {
    const reads = new MemoryReads((await readsOfStoreLackingBlobOfDistant()).bind(cards));
    const selectingAt = (at: number) => reads.bind(inputOf(cards.memberType).rowsWhere("at", at));
    const [selectingNear, selectingDistant, selectingNone] = [selectingAt(1), selectingAt(2), selectingAt(3)];
    expect(linksOf(await selectingNear.readRoots())).toEqual([near.link]);
    expect(await selectingNear.readRootCount()).toBe(1);
    expect(linksOf(await selectingNear.readBlobs())).toEqual(linksOf([near, card, here, schemaRoot]));
    expect([...(await selectingNone.readRoots())]).toEqual([]);
    expect(await selectingNone.readRootCount()).toBe(0);
    expect(await selectingDistant.readRootCount()).toBe(1);
    await expect(selectingDistant.readRoots()).rejects.toMatchObject({ name: "AbsentBlob", link: there.link });
  });

  it.for(rowsRead)(
    "is, of %s, the input of a query read in memory or of tables, which gives what tables read of the query declared of those rows",
    async ([, rows, , linksOfLinked, linksOfLinkedOfRows]) => {
      const { queryable, tables } = await readsOfStoreHolding();
      const inOneStep = tables.bind(linksOfLinkedOfRows);
      const rowsOfOneStep = [...(await inOneStep.readRoots())];
      expect(rowsOfOneStep.map(({ data }) => data.link.link)).toEqual([here.link]);
      for (const readsOfRows of [new MemoryReads(tables.bind(rows)), queryable.readsOf(tables.bind(rows))]) {
        const inTwoSteps = readsOfRows.bind(linksOfLinked);
        expect(linksOf(await inTwoSteps.readRoots())).toEqual(linksOf(rowsOfOneStep));
        expect(linksOf(await inTwoSteps.readBlobs())).toEqual(linksOf(await inOneStep.readBlobs()));
      }
    },
  );
});

describe("the blobs that a table queryable reads", () => {
  it("are read with no table of their own, those held with none at all, as the rows of Link of them are", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    await hold(store, ...variedCards);
    const snapshot = await store.snapshot();
    expect(await blobCountAt(queryable, snapshot)).toBe([...variedCards, here, card, schemaRoot].length);
    const linkOfCard = heldBlobs.linkRows().rowsWhere("link", card.link);
    expect(await queryable.readsAt(snapshot).bind(linkOfCard).readRootCount()).toBe(1);
    expect(tablesKeptOn(store)).toEqual([]);
    expect(await queryable.readsAt(snapshot).bind(cards.blobsLinkedAt("to")).readRootCount()).toBe(1);
    expect(tablesKeptOn(store)).toHaveLength(1);
  });
});

describe("the rows joined where fields hold the same that a table queryable reads", () => {
  it("are refused, where each row on the left gives a joined row, of a row on the left that reads none of a group the rows on the right are of, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const snapshot = await store.snapshot();
    const refusal =
      "rows of Left Joined Row are given of each row on the left, which reads none of a group that the rows on the right are of, and tables do not read those";
    const ofEach = cards
      .groupedBy("to")
      .rowsOfEachGroup((group) => cards.rowsLeftJoinedWhere(group, (sides) => [sides.same("at", "at")]));
    const ofInnerGroups = cards
      .groupedBy("to")
      .rowsOfEachGroup((group) =>
        group
          .groupedBy("name")
          .rowsOfEachGroup((inner) => group.rowsLeftJoinedWhere(inner, (sides) => [sides.same("at", "at")])),
      );

    for (const rows of [ofEach, ofInnerGroups]) {
      expect(() => queryable.readsAt(snapshot).bind(rows)).toThrow(refusal);
    }
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are read, where a joined row is given of the rows that hold the same alone, of a row on the left that reads none of a group the rows on the right are of", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const [here1, there1, there2] = [cardOf({ at: 1 }), cardOf({ at: 1, to: card }), cardOf({ at: 2, to: card })];
    await hold(store, here1, there1, there2);
    const ofEach = cards
      .groupedBy("to")
      .rowsOfEachGroup((group) => cards.rowsJoinedWhere(group, (sides) => [sides.same("at", "at")]));
    expect(
      await queryable
        .readsAt(await store.snapshot())
        .bind(ofEach)
        .readRootCount(),
    ).toBe(5);
  });
});

describe("the rows given of each group that a table queryable reads", () => {
  it("are refused where a union puts rows of a group together with rows that read none of it, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const snapshot = await store.snapshot();
    const refusal =
      "a union of Card puts rows of a group together with rows that read none of it, which tables do not read";
    const mixed = cards.groupedBy("to").rowsOfEachGroup((group) => group.union(cards.rowsWhere("at", 5)));

    for (const rows of [mixed, mixed.rowsWhere("at", 5)]) {
      expect(() => queryable.readsAt(snapshot).bind(rows)).toThrow(refusal);
    }
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are refused where they read none of the group, and no table is made", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const snapshot = await store.snapshot();
    const refusal = "rows of Other are given of each group of Card and read none of it, which tables do not read";
    const others = cards.groupedBy("to").rowsOfEachGroup(() => heldBlobs.rowsOf(other));

    expect(() => queryable.readsAt(snapshot).bind(others)).toThrow(refusal);
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are refused where they read the group within a grouping declared alike alone, as the rows of a group read there are of the inner group", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const snapshot = await store.snapshot();
    const refusal = "rows of Joined Row are given of each group of Card and read none of it, which tables do not read";
    type Group = RowQuery<typeof card>;
    const grouped = cards.groupedBy("name");
    const pairsOf = (left: Group, right: Group) => left.rowsJoinedWhere(right, (sides) => [sides.same("at", "at")]);
    const pairsJoinedToOuter = (left: (outer: Group, inner: Group) => Group) =>
      grouped.rowsOfEachGroup((outer) =>
        grouped.rowsOfEachGroup((inner) => pairsOf(left(outer, inner), inner).rowsJoinedAt("left", outer)),
      );

    const expectRefused = <F extends SchemaObject>(rows: RowQuery<F>) => {
      expect(() => queryable.readsAt(snapshot).bind(rows)).toThrow(refusal);
    };

    expectRefused(grouped.rowsOfEachGroup((outer) => grouped.rowsOfEachGroup((inner) => pairsOf(outer, inner))));
    expectRefused(pairsJoinedToOuter((outer) => outer.rowsWhere("at", 1)));
    expectRefused(pairsJoinedToOuter((_, inner) => inner.rowsWhere("at", 1)));
    expect(tablesKeptOn(store)).toEqual([]);
  });

  it("are refused where they read a group within the group of which rows are given elsewhere, whether or not there are rows to group, and no table is made", async () => {
    const refusal =
      "are given of each group of Card and read a group within it of which rows are given elsewhere, which tables do not read";
    type Group = RowQuery<typeof card>;
    const named = cards.groupedBy("name");
    const pairsOf = (left: Group, right: Group) => left.rowsJoinedWhere(right, (sides) => [sides.same("at", "at")]);
    const ofEachPartByAt = <F extends SchemaObject>(rowsGivenOf: (part: Group) => RowQuery<F>) =>
      named.rowsOfEachGroup((ofOneName) => ofOneName.groupedBy("at").rowsOfEachGroup(rowsGivenOf));
    const pairedWithAnyName = (part: Group) => named.rowsOfEachGroup((ofOneName) => pairsOf(part, ofOneName));
    const pairedWithPartAgain = (left: Group, right: Group) =>
      pairsOf(pairedWithAnyName(left).blobsLinkedAt("left").rowsOf(card), right);

    const filledStore = newStore();
    await hold(filledStore, cardOf({ at: 1, name: "a" }), cardOf({ at: 1, name: "b" }));
    for (const store of [newStore(), filledStore]) {
      const queryable = new TableQueryable(store, memoryDatabase());
      const snapshot = await store.snapshot();
      const expectRefused = <F extends SchemaObject>(rows: RowQuery<F>) => {
        expect(() => queryable.readsAt(snapshot).bind(rows)).toThrow(refusal);
      };

      expectRefused(ofEachPartByAt(pairedWithAnyName));
      expectRefused(ofEachPartByAt((part) => pairedWithPartAgain(part, part)));
      expectRefused(
        ofEachPartByAt((part) => pairedWithPartAgain(part.rowsWhere("name", "a"), part.rowsWhere("name", "b"))),
      );
      expectRefused(
        ofEachPartByAt((part) => part.rowsWithin("at", 0, 2).groupedBy("name").rowsOfEachGroup(pairedWithAnyName)),
      );
      expect(tablesKeptOn(store)).toEqual([]);
    }
  });

  it("are read where a row of a group is joined to rows that read none of it", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const [first, second] = [cardOf({ at: 1 }), cardOf({ at: 2 })];
    const linking = [first, second].map((linked, at) => cardOf({ at: 10 + at, to: linked }));
    await hold(store, first, second, ...linking);
    const joinedRows = cards.groupedBy("at").rowsOfEachGroup((group) => group.rowsJoinedAt("to", cards));
    expect(
      await queryable
        .readsAt(await store.snapshot())
        .bind(joinedRows)
        .readRootCount(),
    ).toBe(2);
  });
});

describe("a table", () => {
  it("is made as it is first read, and not as rows are declared or as an object of its schema is written", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    await hold(store, ...variedCards, encodeObject(other, { at: 1 }));
    heldBlobs.rowsOf(other);
    expect(tablesKeptOn(store)).toEqual([]);
    await readRows(queryable.readsAt(await store.snapshot()), cards);
    expect(tablesKeptOn(store)).toHaveLength(1);
  });

  it("is one for rows declared again of the same schema", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    await hold(store, ...variedCards);
    const snapshot = await store.snapshot();
    const rows = await new QueryableSnapshot(queryable, snapshot).rowsInOrderOf(cards.orderedBy(ascending("at")));
    expect(
      await new QueryableSnapshot(queryable, snapshot).rowsInOrderOf(heldBlobs.rowsOf(card).orderedBy(ascending("at"))),
    ).toEqual(rows);
    expect(tablesKeptOn(store)).toHaveLength(1);
  });

  it("is made for each schema read, also where rows are taken of those that others link to", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const pointer = schema("Pointer", { to: link() });
    await hold(store, ...variedCards.map((to) => encodeObject(pointer, { to })));
    const moment = schema("Moment", { at: integer() });
    const moments = heldBlobs
      .rowsOf(pointer)
      .blobsLinkedAt("to")
      .rowsOf(card)
      .rowsTaking(moment, (taking) => [taking.field("at", "at")]);
    await readRows(queryable.readsAt(await store.snapshot()), moments);
    expect(tablesKeptOn(store)).toHaveLength(2);
  });

  it("is made for the schema of each of the rows in a union", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    await hold(store, ...variedCards, encodeObject(other, { at: 5 }));
    const moment = schema("Moment", { at: integer() });
    const moments = cards
      .rowsTaking(moment, (taking) => [taking.field("at", "at")])
      .union(heldBlobs.rowsOf(other).rowsTaking(moment, (taking) => [taking.field("at", "at")]));
    expect(
      await queryable
        .readsAt(await store.snapshot())
        .bind(moments)
        .readRootCount(),
    ).toBe(variedCards.length);
    expect(tablesKeptOn(store)).toHaveLength(2);
  });

  it("is filled with the blobs written since it was last filled, each read once, and with none on a snapshot it holds", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const [first, second, third] = variedCards;
    const blobsRead = vi.spyOn(store, "get");
    const countReadBy = async (read: () => Promise<unknown>) => {
      blobsRead.mockClear();
      await read();
      return blobsRead.mock.calls.length;
    };

    const early = await store.snapshotAt(await hold(store, first));
    const middle = await store.snapshotAt(await hold(store, second));
    const middleBlobCount = await blobCountAt(queryable, middle);
    expect(await countReadBy(() => queryable.readsAt(middle).bind(cards).readRootCount())).toBe(middleBlobCount);
    expect(
      await countReadBy(() =>
        queryable
          .readsAt(middle)
          .bind(cards.orderedBy(ascending("at")))
          .readRootCount(),
      ),
    ).toBe(0);
    expect(await countReadBy(() => queryable.readsAt(early).bind(cards).readRootCount())).toBe(0);

    const late = await store.snapshotAt(await hold(store, third));
    const lateBlobCount = await blobCountAt(queryable, late);
    expect(await countReadBy(() => queryable.readsAt(late).bind(cards).readRootCount())).toBe(
      lateBlobCount - middleBlobCount,
    );
    expect(await countReadBy(() => queryable.readsAt(late).bind(heldBlobs.rowsOf(other)).readRootCount())).toBe(
      lateBlobCount,
    );
  });
});

describe("the table of the rows a function gives", () => {
  const momentOf = (at: number) => ({ at });
  const momentsNamed = (name = crypto.randomUUID(), onRun = () => {}) =>
    new NamedFunction(name, "moments", other, async function* (tagged) {
      onRun();
      const object = objectFitting(tagged, card);
      if (object !== undefined) yield momentOf(object.data.at);
    });

  it("is made as the rows are first read, and not as they are declared", async () => {
    const store = newStore();
    const moments = momentsNamed();
    const queryable = new TableQueryable(store, memoryDatabase(), new FunctionTable([moments]));
    await hold(store, ...variedCards);
    const momentRows = heldBlobs.rowsOfFunction(moments);
    expect(tablesKeptOn(store)).toEqual([]);
    expect(
      await queryable
        .readsAt(await store.snapshot())
        .bind(momentRows)
        .readRootCount(),
    ).toBe(variedCards.length);
    expect(tablesKeptOn(store)).toHaveLength(1);
  });

  it("is one for each name and schema of the rows, whichever blobs they are given of", async () => {
    const store = newStore();
    const [moments, others] = [momentsNamed(), momentsNamed()];
    const queryable = new TableQueryable(store, memoryDatabase(), new FunctionTable([moments, others]));
    await hold(store, ...variedCards);
    const snapshot = await store.snapshot();
    await queryable.readsAt(snapshot).bind(roots).readRootCount();
    const tablesKeptBefore = tablesKeptOn(store);
    const expectedRowCounts = [
      [heldBlobs.rowsOfFunction(moments), variedCards.length],
      [heldBlobs.rowsOfFunction(others), variedCards.length],
      [roots.rowsOfFunction(moments), variedCards.length],
    ] as const;
    for (const [rows, rowCount] of expectedRowCounts)
      expect(await queryable.readsAt(snapshot).bind(rows).readRootCount()).toBe(rowCount);
    expect(tablesKeptOn(store)).toHaveLength(tablesKeptBefore.length + 2);
  });

  it("is filled of the members that the store does not hold as they are read, the function run on each of them and on no blob held besides", async () => {
    const store = newStore();
    let runCount = 0;
    const moments = momentsNamed(undefined, () => {
      runCount += 1;
    });
    const queryable = new TableQueryable(store, memoryDatabase(), new FunctionTable([moments]));
    await hold(store, ...variedCards);
    const reads = queryable.readsAt(await store.snapshot());
    const timesOfCards = variedCards.map(({ data }) => data.at).toSorted();
    const membersRead = [
      [pointersInOrder, 1, []],
      [pointersReadAgainInOrder, 1, []],
      [pointersOfTwoSchemasInOrder, 2, []],
      [pointersAndCardsInOrder, 1 + variedCards.length, timesOfCards],
    ] as const;

    for (const [ordered, memberCount, timesGiven] of membersRead) {
      const momentRows = ordered.blobsLinkedAt("row").rowsOfFunction(moments);
      runCount = 0;
      expect((await readRows(reads, momentRows)).map(({ data }) => data.at).toSorted()).toEqual(timesGiven);
      expect(runCount).toBe(memberCount);
      expect(await reads.bind(momentRows).readRootCount()).toBe(timesGiven.length);
    }
  });

  it("is filled with the blobs written since it was last filled, the function run once on each object among them, and with none on a snapshot it holds", async () => {
    const store = newStore();
    let runCount = 0;
    const moments = momentsNamed(undefined, () => {
      runCount += 1;
    });
    const queryable = new TableQueryable(store, memoryDatabase(), new FunctionTable([moments]));
    const momentRows = heldBlobs.rowsOfFunction(moments);
    const [first, second, third] = variedCards;
    const countRunBy = async (read: () => Promise<unknown>) => {
      runCount = 0;
      await read();
      return runCount;
    };

    const early = await store.snapshotAt(await hold(store, first));
    const middle = await store.snapshotAt(await hold(store, second));
    const middleBlobCount = await blobCountAt(queryable, middle);
    expect(await countRunBy(() => queryable.readsAt(middle).bind(momentRows).readRoots())).toBe(
      [first, second, card].length,
    );
    expect(
      await countRunBy(() => queryable.readsAt(middle).bind(momentRows.rowsWhere("at", first.data.at)).readRootCount()),
    ).toBe(0);
    expect(await countRunBy(() => queryable.readsAt(early).bind(momentRows).readRootCount())).toBe(0);
    expect(await queryable.readsAt(early).bind(momentRows).readRootCount()).toBe(1);

    const late = await store.snapshotAt(await hold(store, third));
    expect(await countRunBy(() => queryable.readsAt(late).bind(momentRows).readRoots())).toBe(
      (await blobCountAt(queryable, late)) - middleBlobCount,
    );
    expect(await queryable.readsAt(late).bind(momentRows).readRootCount()).toBe(3);
  });
});

describe("a table queryable that reads a query of a closed collection", () => {
  it("keeps no table of it, nor what a function gives of its members", async () => {
    const store = newStore();
    const moments = new NamedFunction(crypto.randomUUID(), "times", schema("Time", { at: integer() }), function* () {
      yield { at: 1 };
    });
    const queryable = new TableQueryable(store, memoryDatabase(), new FunctionTable([moments]));
    const reads = queryable.readsOf(await readClosedCollection(new Collection<Blob>([cardOf({ name: "unheld" })])));
    const given = inputOf(blobType).rowsOf(card).rowsOfFunction(moments);
    expect((await readRows(reads, given)).map(({ data }) => data.at)).toEqual([1]);
    expect(await reads.bind(given).readRootCount()).toBe(1);
    expect(tablesKeptOn(store)).toEqual([]);
    expect(runOn(store.connection, sql`SELECT name FROM temp.sqlite_schema WHERE type = 'table'`)).toEqual([]);
  });
});

describe("the table of the links that blobs hold", () => {
  const pointer = schema("Pointer", { to: link() });
  const pointers = heldBlobs.rowsOf(pointer);
  const pointerTo = (linked: DataObject) => encodeObject(pointer, { to: linked });

  it("is made as rows joined at the links or at the closure of what they link to are first read, and for no other join", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const [first] = variedCards;
    await hold(store, first, pointerTo(first));
    const snapshot = await store.snapshot();
    expect(await queryable.readsAt(snapshot).bind(pointers.rowsJoinedAt("to", cards)).readRootCount()).toBe(1);
    expect(tablesKeptOn(store)).toHaveLength(2);
    expect(await queryable.readsAt(snapshot).bind(pointers.rowsJoinedAtLinksOf("to")).readRootCount()).toBe(2);
    expect(tablesKeptOn(store)).toHaveLength(3);
    expect(await queryable.readsAt(snapshot).bind(pointers.rowsJoinedAtClosureOf("to")).readRootCount()).toBe(
      (await Closure.readFrom(first)).blobs.size,
    );
    expect(tablesKeptOn(store)).toHaveLength(3);
  });

  it("is made of a store that holds no blob, of which no joined row is read", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    expect(await readRows(queryable.readsAt(await store.snapshot()), pointers.rowsJoinedAtClosureOf("to"))).toEqual([]);
  });

  it("is filled with the blobs written since it was last filled, each read once, and with none on a snapshot it holds", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const [first, second] = variedCards;
    const ofLinks = pointers.rowsJoinedAtLinksOf("to");
    const early = await store.snapshotAt(await hold(store, first, pointerTo(first)));
    await queryable.readsAt(early).bind(pointers).readRootCount();
    const blobsRead = vi.spyOn(store, "get");
    const countReadBy = async (read: () => Promise<unknown>) => {
      blobsRead.mockClear();
      await read();
      return blobsRead.mock.calls.length;
    };

    expect(await countReadBy(() => queryable.readsAt(early).bind(ofLinks).readRootCount())).toBe(
      await blobCountAt(queryable, early),
    );
    expect(
      await countReadBy(() => queryable.readsAt(early).bind(pointers.rowsJoinedAtClosureOf("to")).readRootCount()),
    ).toBe(0);
    const late = await store.snapshotAt(await hold(store, second, pointerTo(second)));
    await queryable.readsAt(late).bind(pointers).readRootCount();
    expect(await countReadBy(() => queryable.readsAt(late).bind(ofLinks).readRootCount())).toBe(
      (await blobCountAt(queryable, late)) - (await blobCountAt(queryable, early)),
    );
    expect(await countReadBy(() => queryable.readsAt(early).bind(ofLinks).readRootCount())).toBe(0);
    expect(await queryable.readsAt(early).bind(ofLinks).readRootCount()).toBe(2);
    expect(await queryable.readsAt(late).bind(ofLinks).readRootCount()).toBe(4);
  });
});

describe("the table of the blobs held, each beside the revision it was committed at", () => {
  it("is made as rows of Committed Blob are first read", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    await hold(store, ...variedCards);
    const snapshot = await store.snapshot();
    expect(tablesKeptOn(store)).toEqual([]);
    expect(await queryable.readsAt(snapshot).bind(committedBlobs).readRootCount()).toBe(
      await blobCountAt(queryable, snapshot),
    );
    expect(tablesKeptOn(store)).toHaveLength(1);
  });

  it("is filled with the blobs written since it was last filled and what those link to, and with none on a snapshot it holds", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const [first, second] = variedCards;
    const early = await store.snapshotAt(await hold(store, first));
    const blobsRead = vi.spyOn(store, "get");
    const linksReadBy = async (read: () => Promise<unknown>) => {
      blobsRead.mockClear();
      await read();
      return blobsRead.mock.calls.map(([link]) => link);
    };

    expect(await linksReadBy(() => queryable.readsAt(early).bind(committedBlobs).readRootCount())).toContain(
      first.link,
    );
    const late = await store.snapshotAt(await hold(store, second));
    const linksReadOfLate = await linksReadBy(() => queryable.readsAt(late).bind(committedBlobs).readRootCount());
    expect(linksReadOfLate).toContain(second.link);
    expect(linksReadOfLate).not.toContain(first.link);
    expect(await linksReadBy(() => queryable.readsAt(early).bind(committedBlobs).readRootCount())).toEqual([]);
    expect(await queryable.readsAt(early).bind(committedBlobs).readRootCount()).toBe(
      await blobCountAt(queryable, early),
    );
    expect(await queryable.readsAt(late).bind(committedBlobs).readRootCount()).toBe(await blobCountAt(queryable, late));
  });
});

describe("the table of what a function gives of each member", () => {
  it("is one for each function, whichever members it is given, and is made as what it gives is first read", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    await hold(store, ...variedCards);
    const reads = queryable.readsAt(await store.snapshot());
    const ofCard = heldObjects.objectRows().rowsWhere("schema", card.link);
    expect(tablesKeptOn(store)).toEqual([]);
    expect(await reads.bind(ofCard).readRootCount()).toBe(variedCards.length);
    expect(tablesKeptOn(store)).toHaveLength(2);
    expect(await reads.bind(cards).readRootCount()).toBe(variedCards.length);
    expect(tablesKeptOn(store)).toHaveLength(3);
    expect(await reads.bind(cards.blobsLinkedAt("to").objects()).readRootCount()).toBe(0);
    expect(await reads.bind(heldObjects.rowsOf(card).rowsOf(card)).readRootCount()).toBe(variedCards.length);
    expect(tablesKeptOn(store)).toHaveLength(3);
  });

  it("gives the objects among the blobs at the links of rows given of others, also once read again, or at links nothing tells of", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    await hold(store, ...variedCards);
    const reads = queryable.readsAt(await store.snapshot());
    const membersRead = [
      [pointersInOrder, 1],
      [pointersReadAgainInOrder, 1],
      [pointersOfTwoSchemasInOrder, 2],
      [pointersAndCardsInOrder, 1 + variedCards.length],
    ] as const;

    for (const [ordered, memberCount] of membersRead) {
      const objects = ordered.blobsLinkedAt("row").objects();
      expect(await readRows(reads, objects.linkRows())).toHaveLength(memberCount);
      expect(await reads.bind(objects).readRootCount()).toBe(memberCount);
    }
  });

  it("is filled with the blobs written since it was last filled, each read once, and with none on a snapshot it holds", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const [first, second] = variedCards;
    const early = await store.snapshotAt(await hold(store, first));
    const blobsRead = vi.spyOn(store, "get");
    const countReadBy = async (read: () => Promise<unknown>) => {
      blobsRead.mockClear();
      await read();
      return blobsRead.mock.calls.length;
    };

    expect(await countReadBy(() => queryable.readsAt(early).bind(heldObjects).readRootCount())).toBe(
      await blobCountAt(queryable, early),
    );
    const late = await store.snapshotAt(await hold(store, second));
    expect(await countReadBy(() => queryable.readsAt(late).bind(heldObjects).readRootCount())).toBe(
      (await blobCountAt(queryable, late)) - (await blobCountAt(queryable, early)),
    );
    expect(await countReadBy(() => queryable.readsAt(early).bind(heldObjects).readRootCount())).toBe(0);
    expect(await queryable.readsAt(late).bind(heldObjects).readRootCount()).toBe(
      (await queryable.readsAt(early).bind(heldObjects).readRootCount()) + [second].length,
    );
  });
});
