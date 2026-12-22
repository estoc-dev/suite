import { Blob, Closure, encodeObject, type Link, Reference, type SchemaObject, type TaggedObject } from "@estoc/object";
import { ascending, type Blobs, heldBlobs, linkSchema, orderedRowSchema, type Rows } from "@estoc/query";
import { array, integer, link, optional, schema } from "@estoc/schema";
import { BlobsBackend, type Snapshot, type SqliteStore, Store } from "@estoc/store";
import { quoted, runOn, sql } from "@estoc/store/sqlite";
import { assert, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { TableQueryable } from "../src/index.ts";
import { growingTableOf, RebuiltTable, regroupedTableOf, tableOf } from "../src/node-tables.ts";
import { TablesBackend } from "../src/tables-backend.ts";
import { noTable, rebuiltTableOfEach, updatedTableOfEachThatCan } from "./table-choices.ts";

vi.mock(import("../src/node-tables.ts"), { spy: true });

const card = schema("Card", { at: integer(), to: link(), others: array(link()) });
const moment = schema("Moment", { at: integer() });
const pointer = schema("Pointer", { to: link() });
const pointing = schema("Pointing", { pointer: link() });
const several = schema("Several", { others: array(link()) });
const pair = schema("Pair", { one: link(), two: link() });
const timedPointer = schema("Timed Pointer", { at: integer(), to: link() });
const entry = schema("Entry", { at: integer(), row: link() });
const rowsAtOnce = schema("Rows At Once", { one: link(), other: optional(link()) });

const cards = heldBlobs.rowsOf(card);
const pointers = cards.rowsTaking(pointer, (taking) => [taking.field("to", "to")]);
const pointersInOrder = pointers.orderedBy(ascending("to"));

const [here, there] = [new Blob(Uint8Array.of(1)), new Blob(Uint8Array.of(2))];
const inOrder = [here, there, new Blob(Uint8Array.of(3))].toSorted((one, other) => (one.link < other.link ? -1 : 1));
const cardOf = (at: number, to: Blob) =>
  encodeObject(card, { at, to: Reference.fromBlob(to), others: [Reference.fromBlob(to)] });
const pointerTo = (to: Blob) => encodeObject(pointer, { to: Reference.fromBlob(to) });

const linksOf = (linked: Iterable<{ readonly link: Link<unknown> }>) => [...linked].map(({ link }) => link).toSorted();

const pointersOfEachTimeAt = (index: number) =>
  cards.groupedBy("at").rowsOfEachGroup((group) =>
    group
      .rowsTaking(pointer, (taking) => [taking.field("to", "to")])
      .orderedBy(ascending("to"))
      .rowsWithin("index", index, index + 1),
  );

const backendRead = vi.spyOn(TablesBackend.prototype, "rowsOf");

async function readTellingMissing(queryable: TableQueryable, rows: Rows<SchemaObject>, snapshot: Snapshot) {
  const rowsRead = await queryable.readsAt(snapshot).rowsOf(rows);
  const backendResult = backendRead.mock.settledResults.at(-1);
  assert(backendResult?.type === "fulfilled");
  return { rowsRead, missingLinks: linksOf(backendResult.value.missingBlobs) };
}

describe.each([
  ["the tables made by default", undefined],
  ["no table", noTable],
  ["a table made anew of each collection", rebuiltTableOfEach],
  ["a table updated of each collection that can be", updatedTableOfEachThatCan],
])("the missing blobs read beside rows, with %s,", (_, tableChoice) => {
  let store: SqliteStore;
  let queryable: TableQueryable;

  beforeEach(() => {
    vi.mocked(tableOf).mockReset();
    if (tableChoice !== undefined) vi.mocked(tableOf).mockImplementation(tableChoice);
    store = new Store(new BlobsBackend(memoryDatabase()));
    queryable = new TableQueryable(store, memoryDatabase());
  });

  const hold = async (...roots: readonly TaggedObject[]): Promise<Snapshot> =>
    store.snapshotAt(await store.commit({ roots }));

  async function expectMissing(rows: Rows<SchemaObject>, snapshot: Snapshot, expectedBlobs: readonly Blob[]) {
    const { rowsRead, missingLinks } = await readTellingMissing(queryable, rows, snapshot);
    expect(missingLinks).toEqual(linksOf(expectedBlobs));
    for (const row of rowsRead) await Closure.readFrom(row);
    return rowsRead;
  }

  it("are none for rows that the snapshot holds", async () => {
    expect(await expectMissing(cards, await hold(cardOf(1, here)), [])).toHaveLength(1);
  });

  it("are none where no row is read", async () => {
    const snapshot = await hold(cardOf(1, here));
    expect(await expectMissing(pointersInOrder.rowsWithin("index", 5, 6), snapshot, [])).toEqual([]);
  });

  it("are of the rows read alone, and not of others that the same collections give", async () => {
    const moments = cards.rowsTaking(moment, (taking) => [taking.field("at", "at")]);
    const firstInOrder = moments.orderedBy(ascending("at")).rowsWithin("index", 0, 1);
    await expectMissing(firstInOrder, await hold(cardOf(1, here), cardOf(2, here)), [encodeObject(moment, { at: 1 })]);
  });

  it("are none for a row read that another row read links to", async () => {
    const snapshot = await hold(cardOf(1, here));
    const linkRows = heldBlobs.linkRows();
    const rowsOfUnion = await expectMissing(linkRows.union(linkRows.linkRows()), snapshot, []);
    const reads = queryable.readsAt(snapshot);
    const rowsOfEach = [...(await reads.rowsOf(linkRows)), ...(await reads.rowsOf(linkRows.linkRows()))];
    expect(linksOf(rowsOfUnion)).toEqual(linksOf(rowsOfEach));
  });

  it("include a filtered-out row when a returned row links to it", async () => {
    const snapshot = await hold(cardOf(1, here));
    const linkRows = heldBlobs.linkRows();
    const linkRowOfCard = encodeObject(linkSchema(), { link: Reference.fromBlob(cardOf(1, here)) });
    const union = linkRows.union(linkRows.linkRows());
    await expectMissing(union, snapshot, []);
    await expectMissing(union.rowsWhere("link", linkRowOfCard.link), snapshot, [linkRowOfCard]);
  });

  it("are one blob where two rows read link to it", async () => {
    const snapshot = await hold(cardOf(1, here), cardOf(2, here));
    const pairs = cards
      .rowsJoinedWhere(pointers, (sides) => [sides.same("to", "to")])
      .rowsTaking(pair, (taking) => [taking.field("one", "left"), taking.field("two", "right")]);
    expect(await expectMissing(pairs, snapshot, [pointerTo(here)])).toHaveLength(2);
  });

  it("are one blob where two collections give it", async () => {
    const snapshot = await hold(
      cardOf(1, here),
      encodeObject(pair, { one: Reference.fromBlob(here), two: Reference.fromBlob(there) }),
    );
    const pointersOfPairs = heldBlobs.rowsOf(pair).rowsTaking(pointer, (taking) => [taking.field("to", "one")]);
    const linkRows = pointers.linkRows().union(pointersOfPairs.linkRows());
    expect(await expectMissing(linkRows, snapshot, [pointerTo(here)])).toHaveLength(1);
  });

  it("are the rows of each layer between the rows read and the blobs held", async () => {
    const ordered = encodeObject(orderedRowSchema(), { index: 0, row: Reference.fromBlob(pointerTo(here)) });
    const linkRow = encodeObject(linkSchema(), { link: Reference.fromBlob(ordered) });
    const layers = [linkRow, ordered, pointerTo(here)];
    await expectMissing(pointersInOrder.linkRows().linkRows(), await hold(cardOf(1, here)), layers);
  });

  it("are none for a row that the snapshot holds, and are that row at the snapshot before", async () => {
    const early = await hold(cardOf(1, here));
    await expectMissing(pointersInOrder, early, [pointerTo(here)]);
    await expectMissing(pointersInOrder, await hold(pointerTo(here)), []);
    await expectMissing(pointersInOrder, early, [pointerTo(here)]);
  });

  it("are of the rows that a collection has at the snapshot read, as it gains more", async () => {
    const linkRows = pointers.linkRows().union(pointersInOrder.collectionLinkedAt("row").linkRows());
    const early = await hold(cardOf(1, here));
    const late = await hold(cardOf(2, there));
    await expectMissing(linkRows, early, [pointerTo(here)]);
    await expectMissing(linkRows, late, [pointerTo(here), pointerTo(there)]);
    await expectMissing(linkRows, early, [pointerTo(here)]);
  });

  it("are of the row that a group gives at the snapshot read, also where a row given of blobs held before takes its place", async () => {
    const [least, middle, most] = inOrder;
    assert(least !== undefined && middle !== undefined && most !== undefined);
    const secondOfEachTime = pointersOfEachTimeAt(1);
    const early = await hold(cardOf(1, middle), cardOf(1, most));
    const late = await hold(cardOf(1, least));
    await expectMissing(secondOfEachTime, early, [pointerTo(most)]);
    await expectMissing(secondOfEachTime, late, [pointerTo(middle)]);
    await expectMissing(secondOfEachTime, early, [pointerTo(most)]);
  });

  it("are the rows of each layer also where one of the layers is of rows given of each group", async () => {
    const layersTo = (to: Blob) => {
      const ordered = encodeObject(orderedRowSchema(), { index: 0, row: Reference.fromBlob(pointerTo(to)) });
      return [encodeObject(linkSchema(), { link: Reference.fromBlob(ordered) }), ordered, pointerTo(to)];
    };
    const linkRows = pointersOfEachTimeAt(0).linkRows().linkRows();
    await expectMissing(linkRows, await hold(cardOf(1, here)), layersTo(here));
    await expectMissing(linkRows, await hold(cardOf(2, there)), [...layersTo(here), ...layersTo(there)]);
  });

  it("are the rows that rows put together of each group link to", async () => {
    const ofEachIndex = pointersInOrder.groupedBy("index").rowsOfEachGroup((group) => group);
    await expectMissing(ofEachIndex, await hold(cardOf(1, here)), [pointerTo(here)]);
  });

  it("are the rows whose own link is taken", async () => {
    const pointingRows = pointers.rowsTaking(pointing, (taking) => [taking.link("pointer")]);
    await expectMissing(pointingRows, await hold(cardOf(1, here)), [pointerTo(here)]);
  });

  it("include the left target for both rows and the right target only for the matched row", async () => {
    const moments = cards.rowsTaking(moment, (taking) => [taking.field("at", "at")]);
    const timedPointers = cards.rowsTaking(timedPointer, (taking) => [
      taking.field("at", "at"),
      taking.field("to", "to"),
    ]);
    const entriesOfMoments = moments.rowsTaking(entry, (taking) => [taking.field("at", "at"), taking.link("row")]);
    const earlyEntriesOfPointers = timedPointers
      .rowsTaking(entry, (taking) => [taking.field("at", "at"), taking.link("row")])
      .rowsWithin("at", 0, 2);
    const rows = entriesOfMoments
      .rowsLeftJoinedWhere(earlyEntriesOfPointers, (sides) => [sides.same("at", "at")])
      .rowsTaking(rowsAtOnce, (taking) => [
        taking.fieldAt("one", "left", "row"),
        taking.fieldAt("other", "right", "row"),
      ]);

    const [early, late] = [encodeObject(moment, { at: 1 }), encodeObject(moment, { at: 2 })];
    const pointerOfEarly = encodeObject(timedPointer, { at: 1, to: Reference.fromBlob(here) });
    const rowsExpected = [
      encodeObject(rowsAtOnce, { one: Reference.fromBlob(early), other: Reference.fromBlob(pointerOfEarly) }),
      encodeObject(rowsAtOnce, { one: Reference.fromBlob(late) }),
    ];
    const snapshot = await hold(cardOf(1, here), cardOf(2, there));
    const rowsRead = await expectMissing(rows, snapshot, [early, late, pointerOfEarly]);
    expect(linksOf(rowsRead)).toEqual(linksOf(rowsExpected));
  });

  it("are the rows whose items are unnested", async () => {
    const items = cards.rowsTaking(several, (taking) => [taking.field("others", "others")]).rowsUnnestedAt("others");
    const unnested = encodeObject(several, { others: [Reference.fromBlob(here)] });
    await expectMissing(items, await hold(cardOf(1, here)), [unnested]);
  });

  it("are the rows given of others that a join reaches, at the links of such a row or in its closure", async () => {
    const ordered = encodeObject(orderedRowSchema(), { index: 0, row: Reference.fromBlob(pointerTo(here)) });
    const linkRows = pointersInOrder.linkRows();
    const [ofLinks, ofClosure] = [linkRows.rowsJoinedAtLinksOf("link"), linkRows.rowsJoinedAtClosureOf("link")].map(
      (joinedRows) => joinedRows.rowsTaking(pointing, (taking) => [taking.field("pointer", "right")]),
    );
    assert(ofLinks !== undefined && ofClosure !== undefined);
    const snapshot = await hold(cardOf(1, here));
    const linksRead = await expectMissing(ofLinks, snapshot, [pointerTo(here)]);
    expect(linksRead).toHaveLength(ordered.links.length);
    const closureRead = await expectMissing(ofClosure, snapshot, [ordered, pointerTo(here)]);
    expect(closureRead).toHaveLength((await Closure.readFrom(ordered)).blobs.size);
  });

  it("are the rows put together with blobs that link rows are read of, and none of those blobs", async () => {
    const pointersAsBlobs: Blobs = pointers;
    await expectMissing(heldBlobs.union(pointersAsBlobs).linkRows(), await hold(cardOf(1, here)), [pointerTo(here)]);
  });

  it("are read where each of many collections reads the one before it twice", async () => {
    const joinedWithItself = (rows: typeof pointers) =>
      rows
        .rowsJoinedWhere(rows, (sides) => [sides.same("to", "to")])
        .rowsTaking(pointer, (taking) => [taking.fieldAt("to", "left", "to")]);
    const pointersJoined = Array.from({ length: 10 }).reduce(joinedWithItself, pointers);
    const pointingRows = pointersJoined.rowsTaking(pointing, (taking) => [taking.link("pointer")]);
    const rowsRead = await expectMissing(pointingRows, await hold(cardOf(1, here)), [pointerTo(here)]);
    const pointingHere = encodeObject(pointing, { pointer: Reference.fromBlob(pointerTo(here)) });
    expect(linksOf(rowsRead)).toEqual([pointingHere.link]);
  });
});

const linkRowsOfPointers = pointers.linkRows();
const firstOfEachTime = pointersOfEachTimeAt(0);

describe.each([
  ["gains rows", linkRowsOfPointers, growingTableOf(linkRowsOfPointers), updatedTableOfEachThatCan, [pointerTo(there)]],
  ["gains a group", firstOfEachTime, regroupedTableOf(firstOfEachTime), updatedTableOfEachThatCan, [pointerTo(there)]],
  [
    "is made anew",
    firstOfEachTime,
    new RebuiltTable(firstOfEachTime),
    rebuiltTableOfEach,
    [pointerTo(here), pointerTo(there)],
  ],
])("the blobs kept beside a table that %s", (_, rows, table, tableChoice, blobsKeptAgain) => {
  it("are those that its rows are closed by, and are kept as the table is updated", async () => {
    vi.mocked(tableOf).mockImplementation(tableChoice);
    const store = new Store(new BlobsBackend(memoryDatabase()));
    const queryable = new TableQueryable(store, memoryDatabase());
    const missingAt = async (snapshot: Snapshot) => (await readTellingMissing(queryable, rows, snapshot)).missingLinks;

    const early = await store.snapshotAt(await store.commit({ roots: [cardOf(1, here)] }));
    expect(await missingAt(early)).toEqual([pointerTo(here).link]);
    assert.exists(table);
    runOn(store.connection, sql`DELETE FROM tables.${quoted(`${table.definition} closure`)}`);
    expect(await missingAt(early)).toEqual([]);

    const late = await store.snapshotAt(await store.commit({ roots: [cardOf(2, there)] }));
    expect(await missingAt(late)).toEqual(linksOf(blobsKeptAgain));
  });
});

const pointersAmongBlobs = heldBlobs.union(pointers);

describe.each([
  ["rows kept of those of a table", firstOfEachTime.rowsWhere("index", 0), firstOfEachTime],
  ["the links of blobs that a table gives", pointersAmongBlobs.linkRows(), pointersAmongBlobs],
])("the missing blobs of %s", (_, rows, rowsOfTable) => {
  it("come from the table at its revision and are derived again for an earlier snapshot", async () => {
    vi.mocked(tableOf).mockReset();
    const store = new Store(new BlobsBackend(memoryDatabase()));
    const queryable = new TableQueryable(store, memoryDatabase());
    const missingAt = async (snapshot: Snapshot) => (await readTellingMissing(queryable, rows, snapshot)).missingLinks;

    const early = await store.snapshotAt(await store.commit({ roots: [cardOf(1, here)] }));
    expect(await missingAt(early)).toEqual([pointerTo(here).link]);
    const table = tableOf(rowsOfTable);
    assert.exists(table);
    runOn(store.connection, sql`DELETE FROM tables.${quoted(`${table.definition} closure`)}`);
    expect(await missingAt(early)).toEqual([]);

    const late = await store.snapshotAt(await store.commit({ roots: [cardOf(2, there)] }));
    expect(await missingAt(late)).toEqual([pointerTo(there).link]);
    expect(await missingAt(early)).toEqual([pointerTo(here).link]);
  });
});
