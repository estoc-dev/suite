import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { encodeObject } from "@estoc/object";
import { ascending, heldBlobs, QueryableSnapshot, rowsInIndexOrder } from "@estoc/query";
import { integer, schema } from "@estoc/schema";
import { BlobsBackend, type Snapshot, type SqliteStore, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { readRows } from "../../../query/test/read-rows.ts";
import { TableQueryable } from "../../src/index.ts";

const entry = schema("Entry", { at: integer() });
const entries = heldBlobs.rowsOf(entry);
const entryAt = (at: number) => encodeObject(entry, { at });
const entriesInOrder = entries.orderedBy(ascending("at"));

const firstOfEachNumber = entries
  .groupedBy("at")
  .rowsOfEachGroup((group) => group.orderedBy(ascending("at")).rowsWithin("index", 0, 1).blobsLinkedAt("row"))
  .rowsOf(entry);

async function makeFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "tables-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return folder;
}

function openIn(folder: string, blobsName = "blobs.db") {
  const blobs = new BlobsBackend(nodeDatabase(join(folder, blobsName)));
  const store = new Store(blobs);
  return {
    blobs,
    store,
    queryable: new TableQueryable(store, nodeDatabase(join(folder, "tables.db"))),
  };
}

function openUntilFinishedIn(folder: string, blobsName?: string) {
  const connection = openIn(folder, blobsName);
  onTestFinished(() => connection.blobs.close());
  return connection;
}

const write = (store: SqliteStore, ...ats: readonly number[]) => store.commit({ roots: ats.map(entryAt) });

/** why: on another thread, as what waits for the write holds the one it is on. */
async function startWritingElsewhere(folder: string): Promise<void> {
  const writer = new Worker(
    `
      const { DatabaseSync } = require("node:sqlite");
      const { parentPort, workerData } = require("node:worker_threads");
      const database = new DatabaseSync(workerData.path);
      database.exec("BEGIN IMMEDIATE; INSERT INTO filled VALUES ('of another', 'collection')");
      parentPort.postMessage("writing");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
      database.exec("COMMIT");
      database.close();
    `,
    { eval: true, workerData: { path: join(folder, "tables.db") } },
  );
  onTestFinished(async () => {
    await writer.terminate();
  });
  await once(writer, "message");
}

describe("a table kept in a file", () => {
  it("holds what it was filled with once the file is opened again, and is filled with what was written since", async () => {
    const folder = await makeFolder();
    const first = openIn(folder);
    await write(first.store, 2, 1);
    const linksInOrder = async (from: TableQueryable, snapshot: Snapshot) =>
      rowsInIndexOrder(await readRows(from.readsOf(snapshot), entriesInOrder)).map(({ data }) => data.row.link);
    expect(await linksInOrder(first.queryable, await first.store.snapshot())).toEqual([
      entryAt(1).link,
      entryAt(2).link,
    ]);
    first.blobs.close();

    const { store, queryable } = openUntilFinishedIn(folder);
    const blobsRead = vi.spyOn(store, "get");
    const snapshot = await store.snapshot();
    // why: counted, as reading the rows asks the store for what they link to.
    expect(await queryable.readsOf(snapshot).bind(entriesInOrder).readRootCount()).toBe(2);
    expect(blobsRead).not.toHaveBeenCalled();
    expect(await linksInOrder(queryable, snapshot)).toEqual([entryAt(1).link, entryAt(2).link]);

    const later = await store.snapshotAt(await write(store, 0));
    blobsRead.mockClear();
    expect(await queryable.readsOf(later).bind(entriesInOrder).readRootCount()).toBe(3);
    expect(blobsRead.mock.calls).toEqual([[entryAt(0).link]]);
    expect(await linksInOrder(queryable, later)).toEqual([entryAt(0).link, entryAt(1).link, entryAt(2).link]);
  });

  it("is filled once another connection has committed what it was writing to the file", async () => {
    const folder = await makeFolder();
    const { store, queryable } = openUntilFinishedIn(folder);
    await write(store, 1);
    await readRows(queryable.readsOf(await store.snapshot()), entries);
    await write(store, 2);

    await startWritingElsewhere(folder);

    const rows = await new QueryableSnapshot(queryable, await store.snapshot()).rowsInOrderOf(entriesInOrder);
    expect(rows.map(({ link }) => link)).toEqual([entryAt(1).link, entryAt(2).link]);
  });

  it("is first filled with the rows given of each group once another connection has committed what it was writing to the file", async () => {
    const folder = await makeFolder();
    const { store, queryable } = openUntilFinishedIn(folder);
    await write(store, 1, 2);
    const reads = queryable.readsOf(await store.snapshot());
    await readRows(reads, entries);
    await startWritingElsewhere(folder);

    expect(await reads.bind(firstOfEachNumber).readRootCount()).toBe(2);
  });

  it("gives each connection the rows of the snapshot it reads, also where another has filled it past that", async () => {
    const folder = await makeFolder();
    const [first, second] = [openUntilFinishedIn(folder), openUntilFinishedIn(folder)];
    await write(first.store, 1);
    const early = first.queryable.readsOf(await first.store.snapshot());
    expect(await early.bind(firstOfEachNumber).readRootCount()).toBe(1);
    await write(second.store, 2);
    expect(
      await second.queryable
        .readsOf(await second.store.snapshot())
        .bind(firstOfEachNumber)
        .readRootCount(),
    ).toBe(2);
    expect(await early.bind(firstOfEachNumber).readRootCount()).toBe(1);
  });
});

describe("a file of tables that queryables of two stores fill", () => {
  const entriesAmongBlobs = heldBlobs.blobRows().blobsLinkedAt("blob").rowsOf(entry);
  const entriesOfEither = entries.union(entriesAmongBlobs);
  const firstOfEachAgain = firstOfEachNumber
    .groupedBy("at")
    .rowsOfEachGroup((group) => group.orderedBy(ascending("at")).rowsWithin("index", 0, 1).blobsLinkedAt("row"))
    .rowsOf(entry);
  const rowsKeptInEachWay = [entries, entriesOfEither, firstOfEachNumber, firstOfEachAgain];

  const readNumbers = async (queryable: TableQueryable, snapshot: Snapshot) => {
    const reads = queryable.readsOf(snapshot);
    return Array.fromAsync(rowsKeptInEachWay, async (rows) =>
      (await readRows(reads, rows)).map(({ data }) => data.at).toSorted(),
    );
  };

  it("gives each store its own rows, in whichever order their snapshots are read", async () => {
    const folder = await makeFolder();
    const [one, other] = [openUntilFinishedIn(folder, "one.db"), openUntilFinishedIn(folder, "other.db")];
    const [early, late] = [
      await one.store.snapshotAt(await write(one.store, 1, 2)),
      await one.store.snapshotAt(await write(one.store, 3)),
    ];
    const ofOther = await other.store.snapshotAt(await write(other.store, 2, 5));
    const inEachWay = (...numbers: readonly number[]) => rowsKeptInEachWay.map(() => numbers);

    for (const _ of ["filled", "filled again"]) {
      expect(await readNumbers(one.queryable, early)).toEqual(inEachWay(1, 2));
      expect(await readNumbers(other.queryable, ofOther)).toEqual(inEachWay(2, 5));
      expect(await readNumbers(one.queryable, late)).toEqual(inEachWay(1, 2, 3));
      expect(await readNumbers(other.queryable, ofOther)).toEqual(inEachWay(2, 5));
    }
  });

  it("is read as one store filled it by the other, once that has come to the same roots in batches of its own", async () => {
    const folder = await makeFolder();
    const [one, other] = [openUntilFinishedIn(folder, "one.db"), openUntilFinishedIn(folder, "other.db")];
    await write(one.store, 1, 2);
    await write(one.store, 3);
    await readNumbers(one.queryable, await one.store.snapshot());
    await write(other.store, 3, 2, 1);

    const blobsRead = vi.spyOn(other.store, "get");
    const reads = other.queryable.readsOf(await other.store.snapshot());
    // why: counted, as reading the rows asks the store for what they link to.
    for (const rows of rowsKeptInEachWay) expect(await reads.bind(rows).readRootCount()).toBe(3);
    expect(blobsRead).not.toHaveBeenCalled();
  });
});
