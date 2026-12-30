import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { Closure, encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it, onTestFinished } from "vitest";
import { BlobsBackend, Store } from "../../src/index.ts";
import { nodeDatabase } from "../../src/node.ts";
import {
  describeBlobsBackend,
  nameOfRoots,
  pointersTo,
  putRoots,
  readBlobsOf,
  sortedClosureLinksOf,
  sortedLinksIn,
  sortedLinksOf,
  sortedRootsIn,
} from "../blobs-backend.ts";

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
    const roots = pointersTo("one", "two");
    const writer = new BlobsBackend(nodeDatabase(path));
    await putRoots(writer, roots);
    writer.close();
    const reader = openBlobs(path);
    for (const blob of await readBlobsOf(roots)) expect((await reader.get(blob.link))?.bytes).toEqual(blob.bytes);
    expect(await sortedLinksIn(reader)).toEqual(await sortedClosureLinksOf(roots));
    expect(await sortedRootsIn(reader)).toEqual(sortedLinksOf(roots));
    expect(await reader.revision()).toBe(1);
    expect(await reader.readNameAtRevision(1)).toBe(nameOfRoots(roots));
  });

  it("gives what another backend open on the same file puts", async () => {
    const path = await makeTemporaryPath();
    const [writer, reader] = [openBlobs(path), openBlobs(path)];
    const roots = pointersTo("one");
    await putRoots(writer, roots);
    for (const blob of await readBlobsOf(roots)) expect((await reader.get(blob.link))?.bytes).toEqual(blob.bytes);
    expect(await sortedLinksIn(reader)).toEqual(await sortedClosureLinksOf(roots));
  });

  it("gives what each of two backends open on the same file puts a revision of its own, named by the roots of both", async () => {
    const path = await makeTemporaryPath();
    const [one, other] = [openBlobs(path), openBlobs(path)];
    expect(await putRoots(one, pointersTo("one", "two"))).toBe(1);
    expect(await putRoots(other, pointersTo("two", "three"))).toBe(2);
    expect(await one.revision()).toBe(2);
    expect(await putRoots(one, pointersTo("three"))).toBe(2);
    expect(await sortedLinksIn(one, 1)).toEqual(await sortedClosureLinksOf(pointersTo("one", "two")));
    expect(await sortedRootsIn(one, 1)).toEqual(sortedLinksOf(pointersTo("one", "two")));
    expect(await sortedRootsIn(one, 2)).toEqual(sortedLinksOf(pointersTo("one", "two", "three")));
    expect(await one.readNameAtRevision(1)).toBe(nameOfRoots(pointersTo("one", "two")));
    expect(await one.readNameAtRevision(2)).toBe(nameOfRoots(pointersTo("one", "two", "three")));
  });

  it.for([
    ["roots", pointersTo("one")],
    ["no root", []],
  ] as const)("puts %s though another connection has a write transaction open on the file", async ([, roots]) => {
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
    await putRoots(backend, roots);
    expect(await sortedLinksIn(backend)).toEqual(await sortedClosureLinksOf(roots));
  });
});

describe("a store whose backend has its blobs in a file", () => {
  it("refuses to give a blob whose bytes were changed in the file", async () => {
    const path = await makeTemporaryPath();
    const store = new Store(openBlobs(path));
    const note = encodeObject(anything, { text: "hello" });
    await store.commit({ roots: [note], at: 0 });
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
    await store.commit({ roots: [note], at: 0 });
    expect(await store.get(note.link)).toMatchObject({ bytes: note.bytes });
    expect([...(await Closure.readFrom(await (await store.readHead()).readObject(note.link))).blobs.keys()]).toContain(
      anything.link,
    );
    backend.close();
    expect(await readdir(dirname(path))).toEqual(["store.db"]);
  });
});
