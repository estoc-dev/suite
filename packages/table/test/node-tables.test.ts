import { type DataObject, encodeObject, Reference, type SchemaObject } from "@estoc/object";
import { ascending, committedBlobs, committedRoots, descending, heldBlobs, type RowQuery, roots } from "@estoc/query";
import { integer, link, schema } from "@estoc/schema";
import { BlobsBackend, type Snapshot, type SqliteStore, Store } from "@estoc/store";
import { runOn, sql } from "@estoc/store/sqlite";
import { assert, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { tableUnder } from "../src/filled-tables.ts";
import { TableQueryable } from "../src/index.ts";
import { growingTableOf, type NodeTable, RebuiltTable, regroupedTableOf, tableOf } from "../src/node-tables.ts";
import { noTable, rebuiltTableOfEach, updatedTableOfEachThatCan } from "./table-choices.ts";

vi.mock(import("../src/node-tables.ts"), { spy: true });

beforeEach(() => {
  vi.mocked(tableOf).mockReset();
});

const note = schema("Note", { thread: link(), at: integer() });
const notes = heldBlobs.rowsOf(note);

type Note = DataObject<typeof note>;

const thread = schema("Thread", {});
const [one, other] = [Reference.fromBlob<unknown>(note), Reference.fromBlob<unknown>(thread)] as const;
const noteIn = (thread: Reference<unknown>, at: number): Note => encodeObject(note, { thread, at });

const newStore = (): SqliteStore => new Store(new BlobsBackend(memoryDatabase()));

const hold = async (store: SqliteStore, ...writtenNotes: readonly Note[]): Promise<Snapshot> =>
  store.snapshotAt(await store.commit({ roots: writtenNotes }));

const latestNoteOf = (group: RowQuery<typeof note>) =>
  group
    .orderedBy(descending("at"))
    .rowsWithin("index", 0, 1)
    .rowsTaking(note, (taking) => [taking.fieldAt("thread", "row", "thread"), taking.fieldAt("at", "row", "at")]);

const latestOfEachThread = notes.groupedBy("thread").rowsOfEachGroup(latestNoteOf);
const regroupedTable = regroupedTableOf(latestOfEachThread);
assert.exists(regroupedTable);

const latestWhereAtOne = notes.groupedBy("thread").rowsOfEachGroup((group) => latestNoteOf(group).rowsWhere("at", 1));

const moment = schema("Moment", { at: integer() });

const latestMoments = notes.groupedBy("thread").rowsOfEachGroup((group) =>
  group
    .orderedBy(descending("at"))
    .rowsWithin("index", 0, 1)
    .rowsTaking(moment, (taking) => [taking.fieldAt("at", "row", "at")]),
);

const firstAtEachTime = latestOfEachThread
  .groupedBy("at")
  .rowsOfEachGroup((group) =>
    group.orderedBy(ascending("thread")).rowsWithin("index", 0, 1).collectionLinkedAt("row", group.memberType),
  );

const linksOf = (rows: readonly DataObject[]) => rows.map(({ link }) => link).toSorted();

const inThread = schema("In Thread", { thread: link() });

const linksToLatestThreadOf = (group: RowQuery<typeof note>) =>
  latestNoteOf(group)
    .rowsTaking(inThread, (taking) => [taking.field("thread", "thread")])
    .linkRows();

const linksToThreadOfEachTime = notes.groupedBy("at").rowsOfEachGroup(linksToLatestThreadOf);

const pastReadingEachQueryAtEachSnapshot = { timeout: 30_000 };

describe("the rows read at a snapshot", pastReadingEachQueryAtEachSnapshot, () => {
  const besideLatest = notes.rowsLeftJoinedWhere(latestOfEachThread, (sides) => [
    sides.same("thread", "thread"),
    sides.same("at", "at"),
  ]);
  const latestAmongThreads = latestOfEachThread.orderedBy(ascending("at"));
  const notesWithOthersOfTheirTime = notes
    .groupedBy("thread")
    .rowsOfEachGroup((group) => group.rowsJoinedWhere(notes, (sides) => [sides.same("at", "at")]));
  const latestOfEachTimeOfEachThread = notes
    .groupedBy("thread")
    .rowsOfEachGroup((group) =>
      group
        .groupedBy("at")
        .rowsOfEachGroup((within) =>
          within.orderedBy(descending("at")).rowsWithin("index", 0, 1).collectionLinkedAt("row", within.memberType),
        ),
    );
  const moments = notes.rowsTaking(moment, (taking) => [taking.field("at", "at")]);
  const linksToThreads = notes.rowsTaking(inThread, (taking) => [taking.field("thread", "thread")]).linkRows();
  const notesLinked = notes.blobsLinkedAt("thread").rowsOf(note);
  const rootNotes = roots.rowsOf(note);
  const queries: readonly RowQuery<SchemaObject>[] = [
    notes,
    moments,
    notesLinked,
    committedRoots,
    rootNotes,
    notesLinked.union(rootNotes),
    rootNotes.groupedBy("thread").rowsOfEachGroup(latestNoteOf),
    committedRoots.rowsJoinedAtClosureOf("root"),
    notes.rowsJoinedAt("thread", roots),
    notes.rowsJoinedAtLinksOf("thread"),
    notes.rowsJoinedAtClosureOf("thread"),
    linksToThreads.rowsJoinedAtLinksOf("link"),
    linksToThreads.rowsJoinedAtClosureOf("link"),
    linksToThreadOfEachTime.rowsJoinedAtClosureOf("link"),
    notes.groupedBy("thread").rowsOfEachGroup((group) => linksToLatestThreadOf(group).rowsJoinedAtClosureOf("link")),
    notes.rowsJoinedAt("thread", notes),
    notes.rowsJoinedWhere(rootNotes, (sides) => [sides.same("at", "at")]),
    notes.rowsLeftJoinedWhere(rootNotes, (sides) => [sides.same("at", "at")]),
    notes.orderedBy(descending("at")),
    latestOfEachThread,
    latestMoments,
    firstAtEachTime,
    notesWithOthersOfTheirTime,
    latestOfEachTimeOfEachThread,
    besideLatest,
    besideLatest.rowsLacking("right"),
    latestAmongThreads,
    latestAmongThreads.blobsLinkedAt("row").rowsOf(note),
  ];
  const first = noteIn(one, 1);
  const inFirst = noteIn(Reference.fromBlob(first), 3);
  const heldAheadOfRoot = noteIn(other, 9);
  const commits = [
    (store: SqliteStore) => hold(store, first),
    (store: SqliteStore) => hold(store, noteIn(one, 3), noteIn(other, 2)),
    (store: SqliteStore) => hold(store, noteIn(other, 5), noteIn(one, 2), inFirst),
    (store: SqliteStore) => hold(store, noteIn(Reference.fromBlob(inFirst), 1)),
    (store: SqliteStore) => hold(store, noteIn(Reference.fromBlob(heldAheadOfRoot), 8)),
    (store: SqliteStore) => hold(store, heldAheadOfRoot),
  ];

  async function rowsReadEachTime() {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const snapshots = [await store.snapshot()];
    const results: unknown[] = [];
    const readAllAt = async (snapshot: Snapshot) => {
      const reads = queryable.readsAt(snapshot);
      for (const rows of queries)
        results.push([linksOf(await readRows(reads, rows)), await reads.bind(rows).readRootCount()]);
    };
    for (const commit of commits) {
      snapshots.push(await commit(store));
      for (const at of [-1, -2, 0, -1]) {
        const snapshot = snapshots.at(at);
        assert.exists(snapshot);
        await readAllAt(snapshot);
      }
    }
    return results;
  }

  let resultsByDefault: unknown[];

  beforeAll(async () => {
    resultsByDefault = await rowsReadEachTime();
  }, pastReadingEachQueryAtEachSnapshot.timeout);

  it.each([
    ["no query has a table", noTable],
    ["each has one that is rebuilt", rebuiltTableOfEach],
    ["each has one, which is not rebuilt where it need not be", updatedTableOfEachThatCan],
  ])("are the same where %s, in whatever order the snapshots are read", async (_, tableChoice) => {
    vi.mocked(tableOf).mockImplementation(tableChoice);
    expect(await rowsReadEachTime()).toEqual(resultsByDefault);
  });

  it("are of that snapshot also where a table that their own is made of has been updated at a later one", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const early = queryable.readsAt(await hold(store, noteIn(one, 1)));
    const late = queryable.readsAt(await hold(store, noteIn(one, 2)));

    expect(linksOf(await readRows(late, latestOfEachThread))).toEqual([noteIn(one, 2).link]);
    expect(linksOf(await readRows(early, firstAtEachTime))).toEqual([noteIn(one, 1).link]);
    expect(linksOf(await readRows(late, latestOfEachThread))).toEqual([noteIn(one, 2).link]);
  });
});

const emptyTableOn = ({ connection }: SqliteStore, { definition }: NodeTable) =>
  runOn(connection, sql`DELETE FROM ${tableUnder(definition)}`);

describe.each([
  ["rows that are each given of one blob", latestOfEachThread, regroupedTable],
  ["other rows", firstAtEachTime, new RebuiltTable(firstAtEachTime)],
])("the table of the rows given of each group of %s", (_, rows, table) => {
  it("is read at the snapshot it was updated at alone, and updated at a later one", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const rowsAt = async (snapshot: Snapshot) => linksOf(await readRows(queryable.readsAt(snapshot), rows));

    const early = await hold(store, noteIn(one, 1));
    expect(await rowsAt(early)).toEqual([noteIn(one, 1).link]);
    emptyTableOn(store, table);
    expect(await rowsAt(early)).toEqual([]);

    const late = await hold(store, noteIn(one, 2));
    expect(await rowsAt(late)).toEqual([noteIn(one, 2).link]);
    emptyTableOn(store, table);
    expect(await rowsAt(early)).toEqual([noteIn(one, 1).link]);
    expect(await rowsAt(late)).toEqual([]);
  });

  it("is read by each query given of those rows", async () => {
    const store = newStore();
    const reads = new TableQueryable(store, memoryDatabase()).readsAt(await hold(store, noteIn(one, 1)));
    expect(await reads.bind(rows.rowsWhere("at", 1)).readRootCount()).toBe(1);
    emptyTableOn(store, table);
    expect(await reads.bind(rows.orderedBy(ascending("at"))).readRootCount()).toBe(0);
  });
});

describe("the table of what is given of each group of rows that are each given of one blob", () => {
  const rowsReadOf = async (queryable: TableQueryable, snapshot: Snapshot, rows: RowQuery<SchemaObject>) =>
    linksOf(await readRows(queryable.readsAt(snapshot), rows));

  it("replaces the rows of the groups alone that the rows of later blobs are of", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    await rowsReadOf(queryable, await hold(store, noteIn(one, 1), noteIn(other, 1)), latestOfEachThread);
    emptyTableOn(store, regroupedTable);
    const late = await hold(store, noteIn(one, 2));
    expect(await rowsReadOf(queryable, late, latestOfEachThread)).toEqual([noteIn(one, 2).link]);
  });

  it("leaves out the row of a group that gives none any more", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const early = await hold(store, noteIn(one, 1), noteIn(other, 1));
    expect(await rowsReadOf(queryable, early, latestWhereAtOne)).toEqual(linksOf([noteIn(one, 1), noteIn(other, 1)]));
    const late = await hold(store, noteIn(one, 2));
    expect(await rowsReadOf(queryable, late, latestWhereAtOne)).toEqual([noteIn(other, 1).link]);
    expect(await queryable.readsAt(late).bind(latestWhereAtOne).readRootCount()).toBe(1);
  });

  it("keeps a row that two groups gave where one of them still gives it", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const momentAt = (at: number) => encodeObject(moment, { at });
    const early = await hold(store, noteIn(one, 1), noteIn(other, 1));
    expect(await rowsReadOf(queryable, early, latestMoments)).toEqual([momentAt(1).link]);
    const late = await hold(store, noteIn(one, 2));
    expect(await rowsReadOf(queryable, late, latestMoments)).toEqual(linksOf([momentAt(1), momentAt(2)]));
  });
});

describe("the table of rows that are each given of one blob", () => {
  const notesOfCommittedBlobs = committedBlobs.blobsLinkedAt("blob").rowsOf(note);
  const notesInEither = notes.union(notesOfCommittedBlobs);
  const table = growingTableOf(notesInEither);
  assert.exists(table);

  it("is read at the snapshot it was filled at alone, and takes in at a later one the rows of the blobs put since", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const rowsAt = async (snapshot: Snapshot) => linksOf(await readRows(queryable.readsAt(snapshot), notesInEither));

    const early = await hold(store, noteIn(one, 1));
    expect(await rowsAt(early)).toEqual([noteIn(one, 1).link]);
    emptyTableOn(store, table);
    expect(await rowsAt(early)).toEqual([]);

    const late = await hold(store, noteIn(one, 2));
    expect(await rowsAt(late)).toEqual([noteIn(one, 2).link]);
    expect(await rowsAt(early)).toEqual([noteIn(one, 1).link]);
  });

  it("takes in the rows of the snapshot read alone where the tables it is made of are filled past that", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const rowsAt = async (snapshot: Snapshot) => linksOf(await readRows(queryable.readsAt(snapshot), notesInEither));
    const [first, second, third] = [noteIn(one, 1), noteIn(one, 2), noteIn(one, 3)];

    expect(await rowsAt(await hold(store, first))).toEqual(linksOf([first]));
    const middle = await hold(store, second);
    const late = await hold(store, third);
    for (const rows of [notes, notesOfCommittedBlobs]) await queryable.readsAt(late).bind(rows).readRootCount();

    expect(await rowsAt(middle)).toEqual(linksOf([first, second]));
    expect(await rowsAt(late)).toEqual(linksOf([first, second, third]));
  });
});

describe("the table of rows of committed blobs", () => {
  const ofFirstRevisionOrSecond = committedBlobs
    .rowsWithin("revision", 1, 2)
    .union(committedBlobs.rowsWithin("revision", 2, 3));
  assert.exists(growingTableOf(ofFirstRevisionOrSecond));

  it("takes in at a later snapshot no other row of a blob held before it, which is made a root since", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const rowsAt = async (snapshot: Snapshot) =>
      linksOf(await readRows(queryable.readsAt(snapshot), ofFirstRevisionOrSecond));
    const innerNote = noteIn(one, 1);

    const early = await hold(store, noteIn(Reference.fromBlob(innerNote), 2));
    const rowsRead = await rowsAt(early);
    expect(rowsRead).toEqual(linksOf(await readRows(queryable.readsAt(early), committedBlobs)));

    const late = await hold(store, innerNote);
    expect(late.revision).toBe(early.revision + 1);
    expect(await rowsAt(late)).toEqual(rowsRead);
  });
});

describe("the table of rows that are each given of one root", () => {
  const rootNotes = roots.rowsOf(note);
  const table = growingTableOf(rootNotes);
  assert.exists(table);

  it("takes in at a later snapshot the row of a blob held before it, which is made a root since", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store, memoryDatabase());
    const rowsAt = async (snapshot: Snapshot) => linksOf(await readRows(queryable.readsAt(snapshot), rootNotes));
    const innerNote = noteIn(one, 1);
    const outerNote = noteIn(Reference.fromBlob(innerNote), 2);

    const early = await hold(store, outerNote);
    expect(await rowsAt(early)).toEqual([outerNote.link]);
    emptyTableOn(store, table);

    const late = await hold(store, innerNote);
    expect(late.revision).toBe(early.revision + 1);
    expect(await rowsAt(late)).toEqual([innerNote.link]);
    expect(await rowsAt(early)).toEqual([outerNote.link]);
  });
});
