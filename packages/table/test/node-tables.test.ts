import { type DataObject, encodeObject, LinkValue, type ValueMap } from "@estoc/object";
import { ascending, descending, heldBlobs, type Rows } from "@estoc/query";
import { type DataOf, integer, link, schema } from "@estoc/schema";
import { BlobsBackend, type Snapshot, type SqliteStore, Store } from "@estoc/store";
import { runOn, sql } from "@estoc/store/sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { tableUnder } from "../src/filled-tables.ts";
import { TableQueryable } from "../src/index.ts";
import { RebuiltTable, tableOf } from "../src/node-tables.ts";
import { noTable, rebuiltTableOfEach } from "./table-choices.ts";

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

const latestOfEachThread = notes.groupedBy("thread").rowsOfEachGroup((group) =>
  group
    .orderedBy(descending("at"))
    .rowsWithin("index", 0, 1)
    .rowsTaking(note, (taking) => [taking.fieldAt("thread", "row", "thread"), taking.fieldAt("at", "row", "at")]),
);

const linksOf = (rows: readonly DataObject[]) => rows.map(({ link }) => link).toSorted();

describe("the rows read at a snapshot", () => {
  it("are the same whichever collections a table is kept of, and in whatever order the snapshots are read", async () => {
    const besideLatest = notes.rowsLeftJoinedWhere(latestOfEachThread, (sides) => [
      sides.same("thread", "thread"),
      sides.same("at", "at"),
    ]);
    const latestAmongThreads = latestOfEachThread.orderedBy(ascending("at"));
    const collections: readonly Rows<ValueMap>[] = [
      latestOfEachThread,
      besideLatest,
      besideLatest.rowsLacking("right"),
      latestAmongThreads,
      latestAmongThreads.blobsLinkedAt("row").rowsOf(note),
    ];
    const commits = [[noteIn(one, 1)], [noteIn(one, 3), noteIn(other, 2)], [noteIn(other, 5), noteIn(one, 2)]];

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
        snapshots.push(await hold(store, ...commit));
        for (const at of [-1, -2, 0, -1]) await readAllAt(snapshots.at(at) as Snapshot);
      }
      return results;
    }

    const expectedResults = await rowsReadEachTime();
    for (const tableChoice of [noTable, rebuiltTableOfEach]) {
      vi.mocked(tableOf).mockImplementation(tableChoice);
      expect(await rowsReadEachTime()).toEqual(expectedResults);
    }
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

describe("the table of the rows given of each group", () => {
  const { definition } = new RebuiltTable(latestOfEachThread);
  const emptyTableOn = ({ connection }: SqliteStore) => runOn(connection, sql`DELETE FROM ${tableUnder(definition)}`);

  it("is read at the snapshot it was rebuilt at alone, and rebuilt at a later one", async () => {
    const store = newStore();
    const queryable = new TableQueryable(store);
    const rowsAt = async (snapshot: Snapshot) => linksOf(await queryable.readsAt(snapshot).rowsOf(latestOfEachThread));

    const early = await hold(store, noteIn(one, 1));
    expect(await rowsAt(early)).toEqual([noteIn(one, 1).link]);
    emptyTableOn(store);
    expect(await rowsAt(early)).toEqual([]);

    const late = await hold(store, noteIn(one, 2));
    expect(await rowsAt(late)).toEqual([noteIn(one, 2).link]);
    emptyTableOn(store);
    expect(await rowsAt(early)).toEqual([noteIn(one, 1).link]);
    expect(await rowsAt(late)).toEqual([]);
  });

  it("is read by each collection given of those rows", async () => {
    const store = newStore();
    const reads = new TableQueryable(store).readsAt(await hold(store, noteIn(one, 1)));
    expect(await reads.rowCountOf(latestOfEachThread.rowsWhere("at", 1))).toBe(1);
    emptyTableOn(store);
    expect(await reads.rowCountOf(latestOfEachThread.orderedBy(ascending("at")))).toBe(0);
  });
});
