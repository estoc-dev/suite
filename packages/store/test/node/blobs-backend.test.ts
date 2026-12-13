import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it, onTestFinished } from "vitest";
import { BlobsBackend, Store } from "../../src/index.ts";
import { nodeDatabase } from "../../src/node.ts";
import { blobsOf, describeBlobsBackend, firstLinksIn, utf8 } from "../blobs-backend.ts";

const anything = schema("Anything", { text: string() });

async function makeTemporaryPath(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "store-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return join(folder, "store.db");
}

function openBlobs(path: string): BlobsBackend {
  const backend = new BlobsBackend(nodeDatabase(path));
  onTestFinished(() => backend.close());
  return backend;
}

describeBlobsBackend("a backend of blobs in a file", async () => openBlobs(await makeTemporaryPath()));

describe("a backend of blobs in a file", () => {
  it("gives what was put before, when the file is opened again", async () => {
    const path = await makeTemporaryPath();
    const blobs = blobsOf("one", "two");
    const writer = new BlobsBackend(nodeDatabase(path));
    await writer.put(blobs);
    writer.close();
    const reader = openBlobs(path);
    for (const blob of blobs) expect(await reader.get(blob.link)).toEqual(blob);
    expect(await firstLinksIn(reader)).toEqual(blobs.map(({ link }) => link));
  });

  it("gives what another backend open on the same file puts", async () => {
    const path = await makeTemporaryPath();
    const [writer, reader] = [openBlobs(path), openBlobs(path)];
    const blobs = blobsOf("one");
    await writer.put(blobs);
    expect(await reader.get(utf8("one").link)).toEqual(utf8("one"));
    expect(await firstLinksIn(reader)).toEqual(blobs.map(({ link }) => link));
  });

  it("gives the first so many of its blobs by their order, where their rowids skip some", async () => {
    const [a, b, c] = [utf8("one").link, utf8("two").link, utf8("three").link];
    const path = await makeTemporaryPath();
    const database = new DatabaseSync(path);
    database.exec("CREATE TABLE blobs (link TEXT PRIMARY KEY, bytes BLOB NOT NULL)");
    const insert = database.prepare("INSERT INTO blobs (rowid, link, bytes) VALUES (?, ?, ?)");
    insert.run(1, a, utf8("one").bytes);
    insert.run(2, b, utf8("two").bytes);
    insert.run(7, c, utf8("three").bytes);
    database.close();
    const reader = openBlobs(path);
    expect(await reader.blobCount()).toBe(3);
    expect(await firstLinksIn(reader, 3)).toEqual([a, b, c]);
    expect(await firstLinksIn(reader, 2)).toEqual([a, b]);
  });

  it("puts once another connection has committed what it was writing to the file", async () => {
    const path = await makeTemporaryPath();
    const backend = openBlobs(path);
    const writer = new Worker(
      `
        const { DatabaseSync } = require("node:sqlite");
        const { parentPort, workerData } = require("node:worker_threads");
        const database = new DatabaseSync(workerData.path);
        database.exec("BEGIN IMMEDIATE");
        parentPort.postMessage("writing");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
        database.exec("COMMIT");
        database.close();
      `,
      { eval: true, workerData: { path } },
    );
    onTestFinished(async () => {
      await writer.terminate();
    });
    await once(writer, "message");
    const blobs = blobsOf("one");
    await backend.put(blobs);
    expect(await firstLinksIn(backend)).toEqual(blobs.map(({ link }) => link));
  });
});

describe("a store whose backend has its blobs in a file", () => {
  it("refuses to give a blob whose bytes were changed in the file", async () => {
    const path = await makeTemporaryPath();
    const store = new Store(openBlobs(path));
    const note = encodeObject(anything, { text: "hello" });
    await store.commit({ roots: [note.link], blobs: [note, ...anything.blobs] });
    const file = new DatabaseSync(path);
    onTestFinished(() => file.close());
    file.prepare("UPDATE blobs SET bytes = ? WHERE link = ?").run(new TextEncoder().encode("changed"), note.link);
    await expect(store.get(note.link)).rejects.toThrow(`the blob given for ${note.link}`);
  });
});

describe("a store with nothing made to query it", () => {
  it("takes batches and gives their blobs, and makes no file beside that of its blobs", async () => {
    const path = await makeTemporaryPath();
    const backend = new BlobsBackend(nodeDatabase(path));
    const store = new Store(backend);
    const note = encodeObject(anything, { text: "hello" });
    await store.commit({ roots: [note.link], blobs: [note, ...anything.blobs] });
    expect(await store.get(note.link)).toMatchObject({ bytes: note.bytes });
    expect([...(await store.closure(note.link)).blobs.keys()]).toContain(anything.link);
    backend.close();
    expect(await readdir(dirname(path))).toEqual(["store.db"]);
  });
});
