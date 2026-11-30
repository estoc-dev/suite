import { access, mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { encodeObject, type Link, LinkValue, linkOf, readObjectFitting } from "@estoc/object";
import { type DataOf, link, optional, schema, string } from "@estoc/schema";
import { describe, expect, it, onTestFinished } from "vitest";
import { failureSchema, heldBlobs, indexOver, SqliteBackend, type SqliteFiles, Store } from "../src/index.ts";

const anything = schema("Anything", { text: string(), to: optional(link()) });
const utf8 = (text: string) => new TextEncoder().encode(text);
const object = (data: DataOf<typeof anything>) => encodeObject(anything, data);
const blobsOf = (...texts: string[]) => new Map(texts.map((text) => [linkOf(utf8(text)), utf8(text)]));
const [mapping, otherMapping] = [linkOf(utf8("mapping")), linkOf(utf8("other mapping"))];
const [input, otherInput] = [linkOf(utf8("input")), linkOf(utf8("other input"))];

async function makeTemporaryPath(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "store-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return join(folder, "store.db");
}

function open(files?: SqliteFiles): SqliteBackend {
  const backend = new SqliteBackend(files);
  onTestFinished(() => backend.close());
  return backend;
}

const openBlobsAt = (path: string) => open({ blobsFile: { path } });
const openKeptOutcomesAt = (path: string) => open({ keptOutcomesFile: { path } });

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

describe.each([
  { name: "a SqliteBackend in memory", openNew: async () => open() },
  {
    name: "a SqliteBackend in files",
    openNew: async () =>
      open({ blobsFile: { path: await makeTemporaryPath() }, keptOutcomesFile: { path: await makeTemporaryPath() } }),
  },
])("$name", ({ openNew }) => {
  it("gives back the bytes put under a link, and nothing for a link it was not given", async () => {
    const backend = await openNew();
    const blobs = blobsOf("one", "two");
    await backend.put(blobs);
    for (const [link, bytes] of blobs) {
      expect(await backend.get(link)).toEqual(bytes);
      expect(await backend.has(link)).toBe(true);
    }
    const missingLink = linkOf(utf8("three"));
    expect(await backend.get(missingLink)).toBeUndefined();
    expect(await backend.has(missingLink)).toBe(false);
  });

  it("lists blobs in the order they were first put, each once", async () => {
    const backend = await openNew();
    const [a, b, c] = [linkOf(utf8("a")), linkOf(utf8("b")), linkOf(utf8("c"))];
    await backend.put(blobsOf("a", "b"));
    await backend.put(blobsOf("c", "a"));
    expect(await listOf(backend.blobs())).toEqual([a, b, c]);
  });

  it("lists the blobs after the first `start`, in the order they were first put", async () => {
    const backend = await openNew();
    const [b, c] = [linkOf(utf8("b")), linkOf(utf8("c"))];
    await backend.put(blobsOf("a", "b"));
    await backend.put(blobsOf("c", "a"));
    expect(await listOf(backend.blobs(1))).toEqual([b, c]);
    expect(await listOf(backend.blobs(3))).toEqual([]);
  });

  it("leaves nothing of a put that fails partway", async () => {
    const backend = await openNew();
    const blobs = blobsOf("one", "two");
    const failure = new Error("cut short");
    await expect(backend.put(cutShort(blobs, failure))).rejects.toBe(failure);
    for (const link of blobs.keys()) expect(await backend.has(link)).toBe(false);
    expect(await listOf(backend.blobs())).toEqual([]);
  });

  it("lists a blob put after a put that fails partway right after those put before", async () => {
    const backend = await openNew();
    await backend.put(blobsOf("zero"));
    const failure = new Error("cut short");
    await expect(backend.put(cutShort(blobsOf("one", "two"), failure))).rejects.toBe(failure);
    await backend.put(blobsOf("three"));
    expect(await listOf(backend.blobs(1))).toEqual([linkOf(utf8("three"))]);
  });

  it("gives back the outcome kept for a mapping and an input, and nothing for another of either", async () => {
    const backend = await openNew();
    await backend.keep(mapping, input, utf8("outcome"), new Map());
    expect(await backend.outcomeOf(mapping, input)).toEqual(utf8("outcome"));
    expect(await backend.outcomeOf(otherMapping, input)).toBeUndefined();
    expect(await backend.outcomeOf(mapping, otherInput)).toBeUndefined();
    expect(await backend.outcomeOf(input, mapping)).toBeUndefined();
  });

  it("gives back the rows kept with an outcome, and nothing for a link it was not given", async () => {
    const backend = await openNew();
    const rows = blobsOf("one", "two");
    await backend.keep(mapping, input, utf8("outcome"), rows);
    for (const [link, bytes] of rows) expect(await backend.rowAt(link)).toEqual(bytes);
    expect(await backend.rowAt(linkOf(utf8("three")))).toBeUndefined();
    expect(await backend.rowAt(mapping)).toBeUndefined();
  });

  it("gives the outcome last kept for a mapping and an input, with its rows", async () => {
    const backend = await openNew();
    const laterRows = blobsOf("two", "three");
    await backend.keep(mapping, input, utf8("outcome"), blobsOf("one", "two"));
    await backend.keep(mapping, input, utf8("later outcome"), laterRows);
    expect(await backend.outcomeOf(mapping, input)).toEqual(utf8("later outcome"));
    for (const [link, bytes] of laterRows) expect(await backend.rowAt(link)).toEqual(bytes);
  });

  it("leaves nothing of a keep that fails partway", async () => {
    const backend = await openNew();
    const rows = blobsOf("one", "two");
    const failure = new Error("cut short");
    await expect(backend.keep(mapping, input, utf8("outcome"), cutShort(rows, failure))).rejects.toBe(failure);
    expect(await backend.outcomeOf(mapping, input)).toBeUndefined();
    for (const link of rows.keys()) expect(await backend.rowAt(link)).toBeUndefined();
  });

  it("keeps the blobs and the rows apart, so neither is given for a link of the other", async () => {
    const backend = await openNew();
    const [blobs, rows] = [blobsOf("a blob"), blobsOf("a row")];
    await backend.put(blobs);
    await backend.keep(mapping, input, utf8("outcome"), rows);
    for (const link of blobs.keys()) expect(await backend.rowAt(link)).toBeUndefined();
    for (const link of rows.keys()) expect(await backend.get(link)).toBeUndefined();
    expect(await listOf(backend.blobs())).toEqual([...blobs.keys()]);
  });
});

describe("a SqliteBackend that is closed", () => {
  it("rejects every call", async () => {
    const backend = new SqliteBackend();
    backend.close();
    await expect(backend.get(input)).rejects.toThrow();
    await expect(backend.has(input)).rejects.toThrow();
    await expect(backend.put(blobsOf("one"))).rejects.toThrow();
    await expect(listOf(backend.blobs())).rejects.toThrow();
    await expect(backend.outcomeOf(mapping, input)).rejects.toThrow();
    await expect(backend.rowAt(input)).rejects.toThrow();
    await expect(backend.keep(mapping, input, utf8("outcome"), new Map())).rejects.toThrow();
  });
});

describe("a SqliteBackend with its blobs in a file", () => {
  it("reads what was put before, when the file is opened again", async () => {
    const path = await makeTemporaryPath();
    const blobs = blobsOf("one", "two");
    const writer = new SqliteBackend({ blobsFile: { path } });
    await writer.put(blobs);
    writer.close();
    const reader = openBlobsAt(path);
    for (const [link, bytes] of blobs) expect(await reader.get(link)).toEqual(bytes);
    expect(await listOf(reader.blobs())).toEqual([...blobs.keys()]);
  });

  it("reads what another backend open on the same file puts", async () => {
    const path = await makeTemporaryPath();
    const [writer, reader] = [openBlobsAt(path), openBlobsAt(path)];
    const one = utf8("one");
    await writer.put(new Map([[linkOf(one), one]]));
    expect(await reader.get(linkOf(one))).toEqual(one);
    expect(await listOf(reader.blobs())).toEqual([linkOf(one)]);
  });

  it("keeps none of its outcomes in the file", async () => {
    const path = await makeTemporaryPath();
    const writer = new SqliteBackend({ blobsFile: { path } });
    await writer.keep(mapping, input, utf8("outcome"), blobsOf("one"));
    writer.close();
    expect(await openBlobsAt(path).outcomeOf(mapping, input)).toBeUndefined();
    const database = new DatabaseSync(path);
    onTestFinished(() => database.close());
    expect(database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all()).toEqual([{ name: "blobs" }]);
  });
});

describe("a SqliteBackend given the paths of its files", () => {
  const filesIn = (folder: string, name: string): Required<SqliteFiles> => ({
    blobsFile: { path: join(folder, "blobs", name) },
    keptOutcomesFile: { path: join(folder, "kept", name) },
  });

  async function makeTemporaryFolders(): Promise<string> {
    const folder = dirname(await makeTemporaryPath());
    await Promise.all([mkdir(join(folder, "blobs")), mkdir(join(folder, "kept"))]);
    return folder;
  }

  async function expectFilesHoldingWhatIsPut(files: Required<SqliteFiles>): Promise<void> {
    const blobs = blobsOf("one");
    const writer = new SqliteBackend(files);
    await writer.put(blobs);
    await writer.keep(mapping, input, utf8("outcome"), new Map());
    writer.close();
    await Promise.all([access(files.blobsFile.path), access(files.keptOutcomesFile.path)]);
    const reader = open(files);
    expect(await listOf(reader.blobs())).toEqual([...blobs.keys()]);
    expect(await reader.outcomeOf(mapping, input)).toEqual(utf8("outcome"));
  }

  it("opens files whose paths have characters that a URL sets apart", async () => {
    await expectFilesHoldingWhatIsPut(filesIn(await makeTemporaryFolders(), "a store?mode=memory#100%.db"));
  });

  it.each([":memory:", "file:store.db?mode=memory"])("opens files named %s in the working directory", async (name) => {
    const folder = await makeTemporaryFolders();
    const workingDirectory = process.cwd();
    onTestFinished(() => process.chdir(workingDirectory));
    process.chdir(join(folder, "blobs"));
    await expectFilesHoldingWhatIsPut({
      blobsFile: { path: name },
      keptOutcomesFile: { path: join("..", "kept", "other.db") },
    });
    process.chdir(join(folder, "kept"));
    await expectFilesHoldingWhatIsPut({
      blobsFile: { path: join("..", "blobs", "other.db") },
      keptOutcomesFile: { path: name },
    });
  });

  it("opens the files SQLite opens at the same paths, where `..` comes after a symbolic link", async () => {
    const folder = await makeTemporaryFolders();
    await mkdir(join(folder, "releases", "current"), { recursive: true });
    await symlink(join("releases", "current"), join(folder, "active"));
    // Joined by hand: `join` takes `..` out as a URL does.
    const files = {
      blobsFile: { path: `${folder}/active/../blobs.db` },
      keptOutcomesFile: { path: `${folder}/active/../kept.db` },
    };
    const writer = new SqliteBackend(files);
    await writer.put(blobsOf("one"));
    await writer.keep(mapping, input, utf8("outcome"), new Map());
    writer.close();
    const countIn = (path: string, table: string) => {
      const database = new DatabaseSync(path);
      onTestFinished(() => database.close());
      return database.prepare(`SELECT count(*) AS count FROM ${table}`).get()?.count;
    };
    expect(countIn(files.blobsFile.path, "blobs")).toBe(1);
    expect(countIn(files.keptOutcomesFile.path, "outcomes")).toBe(1);
    expect((await readdir(join(folder, "releases"))).sort()).toEqual(["blobs.db", "current", "kept.db"]);
    expect((await readdir(folder)).sort()).toEqual(["active", "blobs", "kept", "releases"]);
  });
});

describe("a SqliteBackend whose blobs are read only", () => {
  async function pathOfBlobs(blobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<string> {
    const path = await makeTemporaryPath();
    const writer = new SqliteBackend({ blobsFile: { path } });
    await writer.put(blobs);
    writer.close();
    return path;
  }

  it("reads what was put before, and refuses a put", async () => {
    const blobs = blobsOf("one", "two");
    const reader = open({ blobsFile: { path: await pathOfBlobs(blobs), isReadOnly: true } });
    for (const [link, bytes] of blobs) expect(await reader.get(link)).toEqual(bytes);
    expect(await listOf(reader.blobs())).toEqual([...blobs.keys()]);
    await expect(reader.put(blobsOf("three"))).rejects.toThrow("readonly database");
  });

  it.each([
    { name: "in memory", keptOutcomesFileAt: () => undefined },
    { name: "in a file", keptOutcomesFileAt: (path: string) => ({ path }) },
  ])("keeps outcomes $name", async ({ keptOutcomesFileAt }) => {
    const keptOutcomesFile = keptOutcomesFileAt(await makeTemporaryPath());
    const blobsFile = { path: await pathOfBlobs(blobsOf("one")), isReadOnly: true };
    const backend = open(keptOutcomesFile === undefined ? { blobsFile } : { blobsFile, keptOutcomesFile });
    const rows = blobsOf("a row");
    await backend.keep(mapping, input, utf8("outcome"), rows);
    expect(await backend.outcomeOf(mapping, input)).toEqual(utf8("outcome"));
    for (const [link, bytes] of rows) expect(await backend.rowAt(link)).toEqual(bytes);
  });

  it("refuses a file that is missing, and does not make it", async () => {
    const path = await makeTemporaryPath();
    expect(() => new SqliteBackend({ blobsFile: { path, isReadOnly: true } })).toThrow("unable to open database");
    await expect(access(path)).rejects.toThrow(/ENOENT/);
  });

  it("refuses a database without the blobs table and leaves its schema unchanged", async () => {
    const path = await makeTemporaryPath();
    const database = new DatabaseSync(path);
    onTestFinished(() => database.close());
    database.exec("CREATE TABLE notes (text TEXT)");
    expect(() => new SqliteBackend({ blobsFile: { path, isReadOnly: true } })).toThrow("no such table: store.blobs");
    expect(database.prepare("SELECT name FROM sqlite_schema").all()).toEqual([{ name: "notes" }]);
  });
});

describe("a SqliteBackend with its outcomes in a file", () => {
  it("gives what was kept before, when the file is opened again", async () => {
    const path = await makeTemporaryPath();
    const rows = blobsOf("one", "two");
    const writer = new SqliteBackend({ keptOutcomesFile: { path } });
    await writer.keep(mapping, input, utf8("outcome"), rows);
    writer.close();
    const reader = openKeptOutcomesAt(path);
    expect(await reader.outcomeOf(mapping, input)).toEqual(utf8("outcome"));
    for (const [link, bytes] of rows) expect(await reader.rowAt(link)).toEqual(bytes);
  });

  it("gives what another backend open on the same file keeps, whatever blobs each holds", async () => {
    const path = await makeTemporaryPath();
    const [writer, reader] = [openKeptOutcomesAt(path), openKeptOutcomesAt(path)];
    await writer.put(blobsOf("one"));
    await writer.keep(mapping, input, utf8("outcome"), new Map());
    expect(await reader.outcomeOf(mapping, input)).toEqual(utf8("outcome"));
    expect(await listOf(reader.blobs())).toEqual([]);
  });

  it("keeps none of its blobs in the file", async () => {
    const path = await makeTemporaryPath();
    const writer = new SqliteBackend({ keptOutcomesFile: { path } });
    await writer.put(blobsOf("one"));
    writer.close();
    expect(await listOf(openKeptOutcomesAt(path).blobs())).toEqual([]);
  });
});

describe("a store whose backend has its blobs in a file", () => {
  it("reads the same from another store opened on the file", async () => {
    const path = await makeTemporaryPath();
    const note = object({ text: "hello" });
    const reply = object({ text: "hi", to: new LinkValue(note.link) });
    const writer = new Store(openBlobsAt(path));
    await writer.write({ roots: [reply.link], blobs: [note.bytes, reply.bytes, ...anything.blobs] });
    const reader = new Store(openBlobsAt(path));
    expect(await listOf(reader.blobs())).toEqual(await listOf(writer.blobs()));
    expect(await reader.closure(reply.link)).toEqual(await writer.closure(reply.link));
  });

  it("refuses to give a blob whose bytes were changed in the file", async () => {
    const path = await makeTemporaryPath();
    const store = new Store(openBlobsAt(path));
    const note = object({ text: "hello" });
    await store.write({ roots: [note.link], blobs: [note.bytes, ...anything.blobs] });
    const database = new DatabaseSync(path);
    database.prepare("UPDATE blobs SET bytes = ? WHERE link = ?").run(utf8("changed"), note.link);
    database.close();
    await expect(store.get(note.link)).rejects.toThrow(`another blob under ${note.link}`);
  });
});

describe("a store whose backend has its outcomes in a file", () => {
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
    const backend = new SqliteBackend({ blobsFile: { path } });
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
    const files = {
      blobsFile: { path: await makeTemporaryPath() },
      keptOutcomesFile: { path: await makeTemporaryPath() },
    };
    await writeNotes(files.blobsFile.path);
    const backend = new SqliteBackend(files);
    const read = await readOf(new Store(backend), () => {});
    backend.close();
    expect(read).toEqual({ texts: ["hello", "hi"], failures: ["no text"] });
    const givenLinks: Link<unknown>[] = [];
    expect(await readOf(new Store(open(files)), (link) => givenLinks.push(link))).toEqual(read);
    expect(givenLinks).toEqual([]);
  });

  it("reads each blob again once the file is deleted", async () => {
    const files = {
      blobsFile: { path: await makeTemporaryPath() },
      keptOutcomesFile: { path: await makeTemporaryPath() },
    };
    await writeNotes(files.blobsFile.path);
    const backend = new SqliteBackend(files);
    const read = await readOf(new Store(backend), () => {});
    backend.close();
    await rm(files.keptOutcomesFile.path);
    const givenLinks: Link<unknown>[] = [];
    expect(await readOf(new Store(open(files)), (link) => givenLinks.push(link))).toEqual(read);
    expect(givenLinks).toContain(note.link);
  });

  it("keeps what it reads of blobs that are read only", async () => {
    const [blobsPath, outcomesPath] = [await makeTemporaryPath(), await makeTemporaryPath()];
    await writeNotes(blobsPath);
    const files = { blobsFile: { path: blobsPath, isReadOnly: true }, keptOutcomesFile: { path: outcomesPath } };
    const read = await readOf(new Store(open(files)), () => {});
    const givenLinks: Link<unknown>[] = [];
    expect(await readOf(new Store(open(files)), (link) => givenLinks.push(link))).toEqual(read);
    expect(givenLinks).toEqual([]);
  });
});
