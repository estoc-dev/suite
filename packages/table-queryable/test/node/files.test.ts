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

async function write(store: SqliteStore, ...ats: readonly number[]): Promise<Snapshot> {
  await store.commit({ roots: ats.map(entryAt), at: 0 });
  return store.readHead();
}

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
    expect(await linksInOrder(first.queryable, await first.store.readHead())).toEqual([
      entryAt(1).link,
      entryAt(2).link,
    ]);
    first.blobs.close();

    const { store, queryable } = openUntilFinishedIn(folder);
    const blobsRead = vi.spyOn(store, "get");
    const snapshot = await store.readHead();
    // why: counted, as reading the rows asks the store for what they link to.
    expect(await queryable.readsOf(snapshot).bind(entriesInOrder).readRootCount()).toBe(2);
    expect(blobsRead).not.toHaveBeenCalled();
    expect(await linksInOrder(queryable, snapshot)).toEqual([entryAt(1).link, entryAt(2).link]);

    const later = await write(store, 0);
    blobsRead.mockClear();
    expect(await queryable.readsOf(later).bind(entriesInOrder).readRootCount()).toBe(3);
    expect(blobsRead.mock.calls).toEqual([[entryAt(0).link]]);
    expect(await linksInOrder(queryable, later)).toEqual([entryAt(0).link, entryAt(1).link, entryAt(2).link]);
  });

  it("is filled once another connection has committed what it was writing to the file", async () => {
    const folder = await makeFolder();
    const { store, queryable } = openUntilFinishedIn(folder);
    await write(store, 1);
    await readRows(queryable.readsOf(await store.readHead()), entries);
    await write(store, 2);

    await startWritingElsewhere(folder);

    const rows = await new QueryableSnapshot(queryable, await store.readHead()).rowsInOrderOf(entriesInOrder);
    expect(rows.map(({ link }) => link)).toEqual([entryAt(1).link, entryAt(2).link]);
  });

  it("is first filled with the rows given of each group once another connection has committed what it was writing to the file", async () => {
    const folder = await makeFolder();
    const { store, queryable } = openUntilFinishedIn(folder);
    await write(store, 1, 2);
    const reads = queryable.readsOf(await store.readHead());
    await readRows(reads, entries);
    await startWritingElsewhere(folder);

    expect(await reads.bind(firstOfEachNumber).readRootCount()).toBe(2);
  });

  it("gives each connection the rows of the snapshot it reads, also where another has filled it past that", async () => {
    const folder = await makeFolder();
    const [first, second] = [openUntilFinishedIn(folder), openUntilFinishedIn(folder)];
    await write(first.store, 1);
    const early = first.queryable.readsOf(await first.store.readHead());
    expect(await early.bind(firstOfEachNumber).readRootCount()).toBe(1);
    await write(second.store, 2);
    expect(
      await second.queryable
        .readsOf(await second.store.readHead())
        .bind(firstOfEachNumber)
        .readRootCount(),
    ).toBe(2);
    expect(await early.bind(firstOfEachNumber).readRootCount()).toBe(1);
  });

  it("is refused to a queryable of another store than the one it was first opened with", async () => {
    const folder = await makeFolder();
    const { store, queryable } = openUntilFinishedIn(folder);
    await write(store, 1);
    expect(
      await queryable
        .readsOf(await store.readHead())
        .bind(entries)
        .readRootCount(),
    ).toBe(1);

    const other = new BlobsBackend(nodeDatabase(join(folder, "other.db")));
    onTestFinished(() => other.close());
    expect(() => new TableQueryable(new Store(other), nodeDatabase(join(folder, "tables.db")))).toThrow(
      "the database attached as tables was derived of another database than this one",
    );
  });
});
