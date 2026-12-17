import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it, onTestFinished } from "vitest";
import { BlobsBackend, OutdatedSnapshot, Store } from "../../src/index.ts";
import { nodeDatabase } from "../../src/node.ts";
import { blobsOf, describeBlobsBackend, sortedLinksIn, sortedLinksOf, utf8 } from "../blobs-backend.ts";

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
    expect(await sortedLinksIn(reader)).toEqual(sortedLinksOf(blobs));
  });

  it("gives what another backend open on the same file puts", async () => {
    const path = await makeTemporaryPath();
    const [writer, reader] = [openBlobs(path), openBlobs(path)];
    const blobs = blobsOf("one");
    await writer.put(blobs);
    expect(await reader.get(utf8("one").link)).toEqual(utf8("one"));
    expect(await sortedLinksIn(reader)).toEqual(sortedLinksOf(blobs));
  });

  it("gives what each of two backends open on the same file puts a revision of its own", async () => {
    const path = await makeTemporaryPath();
    const [one, other] = [openBlobs(path), openBlobs(path)];
    expect(await one.put(blobsOf("one", "two"))).toBe(1);
    expect(await other.put(blobsOf("two", "three"))).toBe(2);
    expect(await one.revision()).toBe(2);
    expect(await one.put(blobsOf("three"))).toBe(2);
    expect(await sortedLinksIn(one, 1)).toEqual(sortedLinksOf(blobsOf("one", "two")));
  });

  it("refuses to put after a revision where another backend open on the same file put since", async () => {
    const path = await makeTemporaryPath();
    const [one, other] = [openBlobs(path), openBlobs(path)];
    const revision = await one.put(blobsOf("one"));
    await other.put(blobsOf("two"));
    await expect(one.put(blobsOf("three"), revision)).rejects.toThrow(OutdatedSnapshot);
    expect(await other.has(utf8("three").link)).toBe(false);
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
    expect(await sortedLinksIn(backend)).toEqual(sortedLinksOf(blobs));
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
