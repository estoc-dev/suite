import { type DataObject, encodeObject, LinkValue, type ValueMap } from "@estoc/object";
import { ascending, committedBlobs, descending, heldBlobs, type Rows, recordedStatements } from "@estoc/query";
import { type DataOf, integer, link, schema } from "@estoc/schema";
import { BlobsBackend, type Snapshot, type SqliteStore, Store } from "@estoc/store";
import { runOn, sql } from "@estoc/store/sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { tableUnder } from "../src/filled-tables.ts";
import { TableQueryable } from "../src/index.ts";
import { growingTableOf, type NodeTable, RebuiltTable, tableOf } from "../src/node-tables.ts";
import { growingTableOfEachThatCan, noTable, rebuiltTableOfEach } from "./table-choices.ts";

vi.mock(import("../src/node-tables.ts"), { spy: true });

beforeEach(() => {
  vi.mocked(tableOf).mockReset();
});

const note = schema("Note", { thread: link(), at: integer() });
const notes = heldBlobs.rowsOf(note);

type Note = DataObject<DataOf<typeof note>>;

const thread = schema("Thread", {});
const [one, other] = [new LinkValue<unknown>(note.link), new LinkValue<unknown>(thread.link)] as const;
const noteIn = (thread: LinkValue<unknown>, at: number): Note => encodeObject(note, { thread, at });

const newStore = (): SqliteStore => new Store(new BlobsBackend(memoryDatabase()));

const hold = async (store: Store, ...writtenNotes: readonly Note[]): Promise<Snapshot> =>
  store.snapshotAt(
    await store.commit({
      roots: writtenNotes.map(({ link }) => link),
      blobs: [...writtenNotes, ...note.blobs, ...thread.blobs],
    }),
  );

const record = async (store: Store, ...statedNotes: readonly Note[]): Promise<Snapshot> =>
  store.snapshotAt(
    await store.commit({
      statements: statedNotes.map(({ link }) => link),
      blobs: [...statedNotes, ...note.blobs, ...thread.blobs],
    }),
  );

const latestOfEachThread = notes.groupedBy("thread").rowsOfEachGroup((group) =>
  group
    .orderedBy(descending("at"))
    .rowsWithin("index", 0, 1)
    .rowsTaking(note, (taking) => [taking.fieldAt("thread", "row", "thread"), taking.fieldAt("at", "row", "at")]),
);

const linksOf = (rows: readonly DataObject[]) => rows.map(({ link }) => link).toSorted();

describe("the rows read at a snapshot", () => {
  it.each([
    ["no collection has a table", noTable],
    ["each has one that is rebuilt", rebuiltTableOfEach],
    ["each has one, which grows where it can", growingTableOfEachThatCan],
  ])("are the same where %s, in whatever order the snapshots are read", async (_, tableChoice) => {
    const besideLatest = notes.rowsLeftJoinedWhere(latestOfEachThread, (sides) => [
      sides.same("thread", "thread"),
      sides.same("at", "at"),
    ]);
    const latestAmongThreads = latestOfEachThread.orderedBy(ascending("at"));
    const moment = schema("Moment", { at: integer() });
    const moments = notes.rowsTaking(moment, (taking) => [taking.field("at", "at")]);
    const notesLinked = notes.blobsLinkedAt("thread").rowsOf(note);
    const recordedNotes = recordedStatements.rowsOf(note);
    const collections: readonly Rows<ValueMap>[] = [
      notes,
      moments,
      notesLinked,
      recordedNotes,
      notesLinked.union(recordedNotes),
      notes.rowsJoinedAtLinksOf("thread"),
      notes.rowsJoinedAtClosureOf("thread"),
      notes.rowsJoinedAt("thread", notes),
      notes.rowsJoinedWhere(recordedNotes, (sides) => [sides.same("at", "at")]),
      notes.rowsLeftJoinedWhere(recordedNotes, (sides) => [sides.same("at", "at")]),
      notes.orderedBy(descending("at")),
      latestOfEachThread,
      besideLatest,
      besideLatest.rowsLacking("right"),
      latestAmongThreads,
      latestAmongThreads.blobsLinkedAt("row").rowsOf(note),
    ];
    const first = noteIn(one, 1);
    const inFirst = noteIn(new LinkValue(first.link), 3);
    const commits = [
      (store: Store) => hold(store, first),
      (store: Store) => hold(store, noteIn(one, 3), noteIn(other, 2)),
      (store: Store) => hold(store, noteIn(other, 5), noteIn(one, 2), inFirst),
      (store: Store) => record(store, first),
      (store: Store) => hold(store, noteIn(new LinkValue(inFirst.link), 1)),
    ];

    async function rowsReadEachTime() {
      const store = newStore();
      const queryable = new TableQueryable(store);
      const snapshots = [await store.snapshot()];
      const results: unknown[] = [];
      const readAllAt = async (snapshot: Snapshot) => {
        const reads = queryable.readsAt(snapshot);
        for (const rows of collections) results.push([linksOf(await reads.rowsOf(rows)), await reads.rowCountOf(rows)]);
      };
      for (const commit of commits) {
        snapshots.push(await commit(store));
        for (const at of [-1, -2, 0, -1]) await readAllAt(snapshots.at(at) as Snapshot);
      }
      return results;
    }

    const expectedResults = await rowsReadEachTime();
    vi.mocked(tableOf).mockImplementation(tableChoice);
    expect(await rowsReadEachTime()).toEqual(expectedResults);
  });

  it("are of that snapshot also where a table that their own is made of has been rebuilt at a later one", async () => {
    const firstAtEachTime = latestOfEachThread
      .groupedBy("at")
      .rowsOfEachGroup((group) =>
        group.orderedBy(ascending("thread")).rowsWithin("index", 0, 1).collectionLinkedAt("row"),
      );
    const store = newStore();
    const queryable = new TableQueryable(store);
    const early = queryable.readsAt(await hold(store, noteIn(one, 1)));
    const late = queryable.readsAt(await hold(store, noteIn(one, 2)));

    expect(linksOf(await late.rowsOf(latestOfEachThread))).toEqual([noteIn(one, 2).link]);
    expect(linksOf(await early.rowsOf(firstAtEachTime))).toEqual([noteIn(one, 1).link]);
    expect(linksOf(await late.rowsOf(latestOfEachThread))).toEqual([noteIn(one, 2).link]);
  });
});

const emptyTableOn = ({ connection }: SqliteStore, { definition }: NodeTable) =>
  runOn(connection, sql`DELETE FROM ${tableUnder(definition)}`);

describe("the table of the rows given of each group", () => {
  const table = new RebuiltTable(latestOfEachThread);

  it("is read at the snapshot it was rebuilt at alone, and rebuilt at a later one", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const rowsAt = async (snapshot: Snapshot) => linksOf(await queryable.readsAt(snapshot).rowsOf(latestOfEachThread));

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

  it("is read by each collection given of those rows", async () => {
    const store = newStore();
    const reads = new TableQueryable(store).readsAt(await hold(store, noteIn(one, 1)));
    expect(await reads.rowCountOf(latestOfEachThread.rowsWhere("at", 1))).toBe(1);
    emptyTableOn(store, table);
    expect(await reads.rowCountOf(latestOfEachThread.orderedBy(ascending("at")))).toBe(0);
  });
});

describe("the table of rows that are each given of one blob", () => {
  const notesOfCommittedBlobs = committedBlobs.blobsLinkedAt("blob").rowsOf(note);
  const notesInEither = notes.union(notesOfCommittedBlobs);
  const table = growingTableOf(notesInEither) as NodeTable;

  it("is read at the snapshot it was filled at alone, and takes in at a later one the rows of the blobs put since", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const rowsAt = async (snapshot: Snapshot) => linksOf(await queryable.readsAt(snapshot).rowsOf(notesInEither));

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
    const queryable = new TableQueryable(store);
    const rowsAt = async (snapshot: Snapshot) => linksOf(await queryable.readsAt(snapshot).rowsOf(notesInEither));
    const [first, second, third] = [noteIn(one, 1), noteIn(one, 2), noteIn(one, 3)];

    expect(await rowsAt(await hold(store, first))).toEqual(linksOf([first]));
    const middle = await hold(store, second);
    const late = await hold(store, third);
    for (const rows of [notes, notesOfCommittedBlobs]) await queryable.readsAt(late).rowCountOf(rows);

    expect(await rowsAt(middle)).toEqual(linksOf([first, second]));
    expect(await rowsAt(late)).toEqual(linksOf([first, second, third]));
  });
});
