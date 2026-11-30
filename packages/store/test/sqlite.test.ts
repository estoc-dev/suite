import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { encodeObject, type Link, LinkValue, linkOf, readObjectFitting } from "@estoc/object";
import { type DataOf, link, optional, schema, string } from "@estoc/schema";
import { describe, expect, it, onTestFinished } from "vitest";
import { failureSchema, heldBlobs, indexOver, Store } from "../src/index.ts";
import { SqliteBackend, SqliteKeptOutcomes } from "../src/sqlite.ts";

const anything = schema("Anything", { text: string(), to: optional(link()) });
const utf8 = (text: string) => new TextEncoder().encode(text);
const object = (data: DataOf<typeof anything>) => encodeObject(anything, data);
const blobsOf = (...texts: string[]) => new Map(texts.map((text) => [linkOf(utf8(text)), utf8(text)]));

async function makeTemporaryPath(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "store-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return join(folder, "store.db");
}

function open(path: string): SqliteBackend {
  const backend = new SqliteBackend(path);
  onTestFinished(() => backend.close());
  return backend;
}

function openKeptOutcomes(path: string): SqliteKeptOutcomes {
  const keptOutcomes = new SqliteKeptOutcomes(path);
  onTestFinished(() => keptOutcomes.close());
  return keptOutcomes;
}

function cutShort(
  blobs: ReadonlyMap<Link<unknown>, Uint8Array>,
  failure: Error,
): ReadonlyMap<Link<unknown>, Uint8Array> {
  return new Proxy(blobs, {
    get: (target, property) =>
      property === Symbol.iterator
        ? function* () {
            yield* target;
            throw failure;
          }
        : Reflect.get(target, property, target),
  });
}

async function listOf(links: AsyncIterable<Link<unknown>>): Promise<Link<unknown>[]> {
  const list: Link<unknown>[] = [];
  for await (const link of links) list.push(link);
  return list;
}

describe("a SqliteBackend", () => {
  it("reads what was put before, when the file is opened again", async () => {
    const path = await makeTemporaryPath();
    const blobs = blobsOf("one", "two");
    const writer = new SqliteBackend(path);
    await writer.put(blobs);
    writer.close();
    const reader = open(path);
    for (const [link, bytes] of blobs) expect(await reader.get(link)).toEqual(bytes);
    expect(await listOf(reader.blobs())).toEqual([...blobs.keys()]);
  });

  it("reads what another backend open on the same file puts", async () => {
    const path = await makeTemporaryPath();
    const [writer, reader] = [open(path), open(path)];
    const one = utf8("one");
    await writer.put(new Map([[linkOf(one), one]]));
    expect(await reader.get(linkOf(one))).toEqual(one);
    expect(await listOf(reader.blobs())).toEqual([linkOf(one)]);
  });

  it("leaves nothing of a put that fails partway", async () => {
    const backend = open(await makeTemporaryPath());
    const blobs = blobsOf("one", "two");
    const failure = new Error("cut short");
    await expect(backend.put(cutShort(blobs, failure))).rejects.toBe(failure);
    for (const link of blobs.keys()) expect(await backend.has(link)).toBe(false);
    expect(await listOf(backend.blobs())).toEqual([]);
  });

  it("lists a blob put after a put that fails partway right after those put before", async () => {
    const backend = open(await makeTemporaryPath());
    await backend.put(blobsOf("zero"));
    const failure = new Error("cut short");
    await expect(backend.put(cutShort(blobsOf("one", "two"), failure))).rejects.toBe(failure);
    await backend.put(blobsOf("three"));
    expect(await listOf(backend.blobs(1))).toEqual([linkOf(utf8("three"))]);
  });

  it("rejects every call once it is closed", async () => {
    const backend = new SqliteBackend(await makeTemporaryPath());
    backend.close();
    const link = linkOf(utf8("one"));
    await expect(backend.get(link)).rejects.toThrow();
    await expect(backend.has(link)).rejects.toThrow();
    await expect(backend.put(blobsOf("one"))).rejects.toThrow();
    await expect(listOf(backend.blobs())).rejects.toThrow();
  });
});

describe("a SqliteBackend that is read only", () => {
  it("reads what was put before, and refuses a put", async () => {
    const path = await makeTemporaryPath();
    const blobs = blobsOf("one", "two");
    const writer = new SqliteBackend(path);
    await writer.put(blobs);
    writer.close();
    const reader = new SqliteBackend(path, { isReadOnly: true });
    onTestFinished(() => reader.close());
    for (const [link, bytes] of blobs) expect(await reader.get(link)).toEqual(bytes);
    expect(await listOf(reader.blobs())).toEqual([...blobs.keys()]);
    await expect(reader.put(blobsOf("three"))).rejects.toThrow("readonly database");
  });

  it("refuses a file that is missing, and does not make it", async () => {
    const path = await makeTemporaryPath();
    expect(() => new SqliteBackend(path, { isReadOnly: true })).toThrow("unable to open database file");
    await expect(access(path)).rejects.toThrow(/ENOENT/);
  });

  it("refuses a database without the blobs table and leaves its schema unchanged", async () => {
    const path = await makeTemporaryPath();
    const database = new DatabaseSync(path);
    onTestFinished(() => database.close());
    database.exec("CREATE TABLE notes (text TEXT)");
    expect(() => new SqliteBackend(path, { isReadOnly: true })).toThrow("no such table: blobs");
    expect(database.prepare("SELECT name FROM sqlite_schema").all()).toEqual([{ name: "notes" }]);
  });
});

describe("a store in a SqliteBackend", () => {
  it("reads the same from another store opened on the file", async () => {
    const path = await makeTemporaryPath();
    const note = object({ text: "hello" });
    const reply = object({ text: "hi", to: new LinkValue(note.link) });
    const writer = new Store(open(path));
    await writer.write({ roots: [reply.link], blobs: [note.bytes, reply.bytes, ...anything.blobs] });
    const reader = new Store(open(path));
    expect(await listOf(reader.blobs())).toEqual(await listOf(writer.blobs()));
    expect(await reader.closure(reply.link)).toEqual(await writer.closure(reply.link));
  });

  it("refuses to give a blob whose bytes were changed in the file", async () => {
    const path = await makeTemporaryPath();
    const store = new Store(open(path));
    const note = object({ text: "hello" });
    await store.write({ roots: [note.link], blobs: [note.bytes, ...anything.blobs] });
    const database = new DatabaseSync(path);
    database.prepare("UPDATE blobs SET bytes = ? WHERE link = ?").run(utf8("changed"), note.link);
    database.close();
    await expect(store.get(note.link)).rejects.toThrow(`another blob under ${note.link}`);
  });
});

describe("a SqliteKeptOutcomes", () => {
  const [mapping, input] = [linkOf(utf8("mapping")), linkOf(utf8("input"))];

  it("gives what was kept before, when the file is opened again", async () => {
    const path = await makeTemporaryPath();
    const rows = blobsOf("one", "two");
    const writer = new SqliteKeptOutcomes(path);
    await writer.keep(mapping, input, utf8("outcome"), rows);
    writer.close();
    const reader = openKeptOutcomes(path);
    expect(await reader.outcomeOf(mapping, input)).toEqual(utf8("outcome"));
    for (const [link, bytes] of rows) expect(await reader.rowAt(link)).toEqual(bytes);
  });

  it("leaves nothing of a keep that fails partway", async () => {
    const keptOutcomes = openKeptOutcomes(await makeTemporaryPath());
    const rows = blobsOf("one", "two");
    const failure = new Error("cut short");
    await expect(keptOutcomes.keep(mapping, input, utf8("outcome"), cutShort(rows, failure))).rejects.toBe(failure);
    expect(await keptOutcomes.outcomeOf(mapping, input)).toBeUndefined();
    for (const link of rows.keys()) expect(await keptOutcomes.rowAt(link)).toBeUndefined();
  });

  it("rejects every call once it is closed", async () => {
    const keptOutcomes = new SqliteKeptOutcomes(await makeTemporaryPath());
    keptOutcomes.close();
    await expect(keptOutcomes.outcomeOf(mapping, input)).rejects.toThrow();
    await expect(keptOutcomes.rowAt(input)).rejects.toThrow();
    await expect(keptOutcomes.keep(mapping, input, utf8("outcome"), new Map())).rejects.toThrow();
  });
});

describe("a store that keeps outcomes in a SqliteKeptOutcomes", () => {
  const textSchema = schema("Text", { text: string() });
  const [note, reply, textless] = [object({ text: "hello" }), object({ text: "hi" }), object({ text: "" })];

  function textsCalling(onRead: (link: Link<unknown>) => void) {
    return indexOver(heldBlobs, textSchema, "texts", async function* ({ link }, reader) {
      onRead(link);
      const read = await readObjectFitting(reader, link, anything);
      if (read === undefined) return;
      if (read.data.text === "") throw new Error("no text");
      yield { text: read.data.text };
    });
  }

  async function writeNotes(path: string): Promise<void> {
    const backend = new SqliteBackend(path);
    await new Store(backend).write({
      roots: [note.link, reply.link, textless.link],
      blobs: [note.bytes, reply.bytes, textless.bytes, ...anything.blobs],
    });
    backend.close();
  }

  async function readOf(store: Store, onRead: (link: Link<unknown>) => void) {
    const rows = textsCalling(onRead).boundTo(await store.snapshot());
    const texts: string[] = [];
    for await (const { data } of rows.orderedBy("text")) texts.push(data.text);
    const failures: string[] = [];
    for await (const { data } of rows.results.rowsOf(failureSchema)) failures.push(data.error);
    return { texts, failures };
  }

  it("gives what a store before it read of each blob, when both files are opened again", async () => {
    const [blobsPath, outcomesPath] = [await makeTemporaryPath(), await makeTemporaryPath()];
    await writeNotes(blobsPath);
    const keptOutcomes = new SqliteKeptOutcomes(outcomesPath);
    const read = await readOf(new Store(open(blobsPath), keptOutcomes), () => {});
    keptOutcomes.close();
    expect(read).toEqual({ texts: ["hello", "hi"], failures: ["no text"] });
    const givenLinks: Link<unknown>[] = [];
    const laterStore = new Store(open(blobsPath), openKeptOutcomes(outcomesPath));
    expect(await readOf(laterStore, (link) => givenLinks.push(link))).toEqual(read);
    expect(givenLinks).toEqual([]);
  });

  it("keeps what it reads of a backend that is read only", async () => {
    const [blobsPath, outcomesPath] = [await makeTemporaryPath(), await makeTemporaryPath()];
    await writeNotes(blobsPath);
    const backend = new SqliteBackend(blobsPath, { isReadOnly: true });
    onTestFinished(() => backend.close());
    const store = new Store(backend, openKeptOutcomes(outcomesPath));
    const read = await readOf(store, () => {});
    const givenLinks: Link<unknown>[] = [];
    expect(await readOf(store, (link) => givenLinks.push(link))).toEqual(read);
    expect(givenLinks).toEqual([]);
  });
});
