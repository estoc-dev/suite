import {
  type Blob,
  Closure,
  decodeBlob,
  encodeObject,
  type Link,
  type SchemaObject,
  type TaggedObject,
} from "@estoc/object";
import {
  ascending,
  FunctionTable,
  heldBlobs,
  linkSchema,
  orderedRowSchema,
  type Query,
  type RowQuery,
} from "@estoc/query";
import { array, integer, link, optional, schema } from "@estoc/schema";
import { BlobsBackend, type Snapshot, type SqliteStore, Store } from "@estoc/store";
import { quoted, readLink, runOn, sql } from "@estoc/store/sqlite";
import { assert, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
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

const [here, there] = [decodeBlob(Uint8Array.of(1)), decodeBlob(Uint8Array.of(2))];
const inOrder = [here, there, decodeBlob(Uint8Array.of(3))].toSorted((one, other) => (one.link < other.link ? -1 : 1));
const cardOf = (at: number, to: Blob) => encodeObject(card, { at, to, others: [to] });
const pointerTo = (to: Blob) => encodeObject(pointer, { to });

const linksOf = (linked: Iterable<{ readonly link: Link<unknown> }>) => [...linked].map(({ link }) => link).toSorted();

const pointersOfEachTimeAt = (index: number) =>
  cards.groupedBy("at").rowsOfEachGroup((group) =>
    group
      .rowsTaking(pointer, (taking) => [taking.field("to", "to")])
      .orderedBy(ascending("to"))
      .rowsWithin("index", index, index + 1),
  );

const backendOn = (store: SqliteStore) => new TablesBackend(store, memoryDatabase(), new FunctionTable([]));

async function commitAndReadHead(store: SqliteStore, ...roots: readonly TaggedObject[]): Promise<Snapshot> {
  await store.commit({ roots, at: 0 });
  return store.readHead();
}

async function readTellingMissing(backend: TablesBackend, rows: RowQuery<SchemaObject>, snapshot: Snapshot) {
  const { members, blobsBesideInput } = await backend.readsOf(snapshot, rows).readMembers();
  const rowsRead = members.map((member) => rows.memberType.parseMember(member));
  const linksRead = new Set(linksOf(rowsRead));
  return { rowsRead, missingLinks: linksOf(blobsBesideInput).filter((link) => !linksRead.has(link)) };
}

describe.each([
  ["the tables made by default", undefined],
  ["no table", noTable],
  ["a table made anew of each query", rebuiltTableOfEach],
  ["a table updated of each query that can be", updatedTableOfEachThatCan],
])("the missing blobs read beside rows, with %s,", (_, tableChoice) => {
  let store: SqliteStore;
  let backend: TablesBackend;

  beforeEach(() => {
    vi.mocked(tableOf).mockReset();
    if (tableChoice !== undefined) vi.mocked(tableOf).mockImplementation(tableChoice);
    store = new Store(new BlobsBackend(memoryDatabase()));
    backend = backendOn(store);
  });

  const hold = (...roots: readonly TaggedObject[]): Promise<Snapshot> => commitAndReadHead(store, ...roots);

  async function expectMissing(rows: RowQuery<SchemaObject>, snapshot: Snapshot, expectedBlobs: readonly Blob[]) {
    const { rowsRead, missingLinks } = await readTellingMissing(backend, rows, snapshot);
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

  it("are of the rows read alone, and not of others that the same queries give", async () => {
    const moments = cards.rowsTaking(moment, (taking) => [taking.field("at", "at")]);
    const firstInOrder = moments.orderedBy(ascending("at")).rowsWithin("index", 0, 1);
    await expectMissing(firstInOrder, await hold(cardOf(1, here), cardOf(2, here)), [encodeObject(moment, { at: 1 })]);
  });

  it("are none for a row read that another row read links to", async () => {
    const snapshot = await hold(cardOf(1, here));
    const linkRows = heldBlobs.linkRows();
    const rowsOfUnion = await expectMissing(linkRows.union(linkRows.linkRows()), snapshot, []);
    const ofBlobs = await readTellingMissing(backend, linkRows, snapshot);
    const ofRows = await readTellingMissing(backend, linkRows.linkRows(), snapshot);
    const rowsOfEach = [...ofBlobs.rowsRead, ...ofRows.rowsRead];
    expect(linksOf(rowsOfUnion)).toEqual(linksOf(rowsOfEach));
  });

  it("include a filtered-out row when a returned row links to it", async () => {
    const snapshot = await hold(cardOf(1, here));
    const linkRows = heldBlobs.linkRows();
    const linkRowOfCard = encodeObject(linkSchema(), { link: cardOf(1, here) });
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

  it("are one blob where two queries give it", async () => {
    const snapshot = await hold(cardOf(1, here), encodeObject(pair, { one: here, two: there }));
    const pointersOfPairs = heldBlobs.rowsOf(pair).rowsTaking(pointer, (taking) => [taking.field("to", "one")]);
    const linkRows = pointers.linkRows().union(pointersOfPairs.linkRows());
    expect(await expectMissing(linkRows, snapshot, [pointerTo(here)])).toHaveLength(1);
  });

  it("are the rows of each layer between the rows read and the blobs held", async () => {
    const ordered = encodeObject(orderedRowSchema(), { index: 0, row: pointerTo(here) });
    const linkRow = encodeObject(linkSchema(), { link: ordered });
    const layers = [linkRow, ordered, pointerTo(here)];
    await expectMissing(pointersInOrder.linkRows().linkRows(), await hold(cardOf(1, here)), layers);
  });

  it("are none for a row that the snapshot holds, and are that row at the snapshot before", async () => {
    const early = await hold(cardOf(1, here));
    await expectMissing(pointersInOrder, early, [pointerTo(here)]);
    await expectMissing(pointersInOrder, await hold(pointerTo(here)), []);
    await expectMissing(pointersInOrder, early, [pointerTo(here)]);
  });

  it("are of the rows that a query gives at the snapshot read, as it gives more", async () => {
    const linkRows = pointers.linkRows().union(pointersInOrder.blobsLinkedAt("row").linkRows());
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
      const ordered = encodeObject(orderedRowSchema(), { index: 0, row: pointerTo(to) });
      return [encodeObject(linkSchema(), { link: ordered }), ordered, pointerTo(to)];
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
    const pointerOfEarly = encodeObject(timedPointer, { at: 1, to: here });
    const rowsExpected = [
      encodeObject(rowsAtOnce, { one: early, other: pointerOfEarly }),
      encodeObject(rowsAtOnce, { one: late }),
    ];
    const snapshot = await hold(cardOf(1, here), cardOf(2, there));
    const rowsRead = await expectMissing(rows, snapshot, [early, late, pointerOfEarly]);
    expect(linksOf(rowsRead)).toEqual(linksOf(rowsExpected));
  });

  it("are the rows whose items are unnested", async () => {
    const items = cards.rowsTaking(several, (taking) => [taking.field("others", "others")]).rowsUnnestedAt("others");
    const unnested = encodeObject(several, { others: [here] });
    await expectMissing(items, await hold(cardOf(1, here)), [unnested]);
  });

  it("are the rows given of others that a join reaches, at the links of such a row or in its closure", async () => {
    const ordered = encodeObject(orderedRowSchema(), { index: 0, row: pointerTo(here) });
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
    const pointersAsBlobs: Query = pointers;
    await expectMissing(heldBlobs.union(pointersAsBlobs).linkRows(), await hold(cardOf(1, here)), [pointerTo(here)]);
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
    const backend = backendOn(store);
    const missingAt = async (snapshot: Snapshot) => (await readTellingMissing(backend, rows, snapshot)).missingLinks;

    const early = await commitAndReadHead(store, cardOf(1, here));
    expect(await missingAt(early)).toEqual([pointerTo(here).link]);
    assert.exists(table);
    const blobsKept = sql`tables.${quoted(`${table.definition} closure`)}`;
    runOn(store.connection, sql`DELETE FROM ${blobsKept}`);

    const late = await commitAndReadHead(store, cardOf(2, there));
    await backend.readsOf(late, rows).readMemberCount();
    const linksKept = runOn(store.connection, sql`SELECT link FROM ${blobsKept}`).map(({ link }) => readLink(link));
    expect(linksKept.toSorted()).toEqual(linksOf(blobsKeptAgain));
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
    const backend = backendOn(store);
    const missingAt = async (snapshot: Snapshot) => (await readTellingMissing(backend, rows, snapshot)).missingLinks;

    const early = await commitAndReadHead(store, cardOf(1, here));
    expect(await missingAt(early)).toEqual([pointerTo(here).link]);
    const table = tableOf(rowsOfTable);
    assert.exists(table);
    runOn(store.connection, sql`DELETE FROM tables.${quoted(`${table.definition} closure`)}`);
    const lackingPointerToHere = { name: "AbsentBlob", link: pointerTo(here).link };
    await expect(missingAt(early)).rejects.toMatchObject(lackingPointerToHere);

    const late = await commitAndReadHead(store, cardOf(2, there));
    await expect(missingAt(late)).rejects.toMatchObject(lackingPointerToHere);
    expect(await missingAt(early)).toEqual([pointerTo(here).link]);
  });
});
