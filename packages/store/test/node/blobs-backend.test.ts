import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it, onTestFinished } from "vitest";
import { BlobsBackend, Store } from "../../src/index.ts";
import { nodeDatabase } from "../../src/node.ts";
import { describeBlobsBackend } from "../blobs-backend.ts";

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

describe("a store whose backend has its blobs in a file", () => {
  it("refuses to give a blob whose bytes were changed in the file", async () => {
    const path = await makeTemporaryPath();
    const store = new Store(openBlobs(path));
    const note = encodeObject(anything, { text: "hello" });
    await store.commit({ roots: [note.link], blobs: [note.bytes, ...anything.blobs] });
    const file = new DatabaseSync(path);
    onTestFinished(() => file.close());
    file.prepare("UPDATE blobs SET bytes = ? WHERE link = ?").run(new TextEncoder().encode("changed"), note.link);
    await expect(store.get(note.link)).rejects.toThrow(`another blob under ${note.link}`);
  });
});

describe("a store with nothing made to query it", () => {
  it("takes batches and gives their blobs, and makes no file beside that of its blobs", async () => {
    const path = await makeTemporaryPath();
    const backend = new BlobsBackend(nodeDatabase(path));
    const store = new Store(backend);
    const note = encodeObject(anything, { text: "hello" });
    await store.commit({ roots: [note.link], blobs: [note.bytes, ...anything.blobs] });
    expect(await store.get(note.link)).toEqual(note.bytes);
    expect([...(await store.closure(note.link)).keys()]).toContain(anything.link);
    backend.close();
    expect(await readdir(dirname(path))).toEqual(["store.db"]);
  });
});
