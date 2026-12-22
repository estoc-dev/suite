import { Blob, Closure, encodeObject, type Link, Reference, type SchemaObject, type TaggedObject } from "@estoc/object";
import { ascending, type Blobs, heldBlobs, linkSchema, orderedRowSchema, type Rows } from "@estoc/query";
import { array, integer, link, schema } from "@estoc/schema";
import { BlobsBackend, type Snapshot, type SqliteStore, Store } from "@estoc/store";
import { assert, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { TableQueryable } from "../src/index.ts";
import { tableOf } from "../src/node-tables.ts";
import { TablesBackend } from "../src/tables-backend.ts";
import { noTable, rebuiltTableOfEach, updatedTableOfEachThatCan } from "./table-choices.ts";

vi.mock(import("../src/node-tables.ts"), { spy: true });

const card = schema("Card", { at: integer(), to: link(), others: array(link()) });
const moment = schema("Moment", { at: integer() });
const pointer = schema("Pointer", { to: link() });
const pointing = schema("Pointing", { pointer: link() });
const several = schema("Several", { others: array(link()) });
const pair = schema("Pair", { one: link(), two: link() });

const cards = heldBlobs.rowsOf(card);
const pointers = cards.rowsTaking(pointer, (taking) => [taking.field("to", "to")]);
const pointersInOrder = pointers.orderedBy(ascending("to"));

const [here, there] = [new Blob(Uint8Array.of(1)), new Blob(Uint8Array.of(2))];
const cardOf = (at: number, to: Blob) =>
  encodeObject(card, { at, to: Reference.fromBlob(to), others: [Reference.fromBlob(to)] });
const pointerTo = (to: Blob) => encodeObject(pointer, { to: Reference.fromBlob(to) });

const linksOf = (linked: Iterable<{ readonly link: Link<unknown> }>) => [...linked].map(({ link }) => link).toSorted();

const backendRead = vi.spyOn(TablesBackend.prototype, "rowsOf");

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
    const rowsRead = await queryable.readsAt(snapshot).rowsOf(rows);
    const backendResult = backendRead.mock.settledResults.at(-1);
    assert(backendResult?.type === "fulfilled");
    expect(linksOf(backendResult.value.missingBlobs)).toEqual(linksOf(expectedBlobs));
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

  it("are the rows that rows put together of each group link to", async () => {
    const ofEachIndex = pointersInOrder.groupedBy("index").rowsOfEachGroup((group) => group);
    await expectMissing(ofEachIndex, await hold(cardOf(1, here)), [pointerTo(here)]);
  });

  it("are the rows whose own link is taken", async () => {
    const pointingRows = pointers.rowsTaking(pointing, (taking) => [taking.link("pointer")]);
    await expectMissing(pointingRows, await hold(cardOf(1, here)), [pointerTo(here)]);
  });

  it("are the rows whose items are unnested", async () => {
    const items = cards.rowsTaking(several, (taking) => [taking.field("others", "others")]).rowsUnnestedAt("others");
    const unnested = encodeObject(several, { others: [Reference.fromBlob(here)] });
    await expectMissing(items, await hold(cardOf(1, here)), [unnested]);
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
