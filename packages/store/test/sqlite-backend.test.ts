import { access, mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
  readObjectFitting,
} from "@estoc/object";
import { any, array, boolean, type DataOf, integer, link, optional, schema, string } from "@estoc/schema";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  type FieldValue,
  failureSchema,
  heldBlobs,
  indexOver,
  type KeptObject,
  type KeptOutcome,
  type RowWithValues,
  SqliteBackend,
  type SqliteFiles,
  Store,
  successSchema,
} from "../src/index.ts";

const anything = schema("Anything", { text: string(), to: optional(link()) });
const utf8 = (text: string) => new TextEncoder().encode(text);
const object = (data: DataOf<typeof anything>) => encodeObject(anything, data);
const blobsOf = (...texts: string[]) => new Map(texts.map((text) => [linkOf(utf8(text)), utf8(text)]));
const [mapping, otherMapping] = [linkOf(utf8("mapping")), linkOf(utf8("other mapping"))];
const [input, otherInput] = [linkOf(utf8("input")), linkOf(utf8("other input"))];

const keptObjectOf = (text: string): KeptObject => ({ link: linkOf(utf8(text)), bytes: utf8(text) });

const givenRow = (text: string, values: Readonly<Record<string, FieldValue>> = {}): RowWithValues => ({
  row: keptObjectOf(text),
  success: keptObjectOf(`${text} was given`),
  valuesByField: new Map(Object.entries(values)),
});

const rowsGiven = (...texts: string[]) => ({ rows: texts.map((text) => givenRow(text)) });
const thrown = { failure: keptObjectOf("it threw") };

/** The values are kept for SQL, and a backend gives none of them back. */
const keptOf = ({ rows }: { readonly rows: readonly RowWithValues[] }): KeptOutcome => ({
  rows: rows.map(({ row, success }) => ({ row, success })),
});

function openDatabaseAt(path: string): DatabaseSync {
  const database = new DatabaseSync(path);
  onTestFinished(() => database.close());
  return database;
}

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

function cutShort<K, V>(entries: ReadonlyMap<K, V>, failure: Error): ReadonlyMap<K, V> {
  return new Proxy(entries, {
    get: (target, property) =>
      property === Symbol.iterator
        ? function* () {
            yield* target;
            throw failure;
          }
        : Reflect.get(target, property, target),
  });
}

async function listOf<T>(items: AsyncIterable<T>): Promise<T[]> {
  const list: T[] = [];
  for await (const item of items) list.push(item);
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

  it("gives back the rows kept for a mapping and an input, and nothing for another of either", async () => {
    const backend = await openNew();
    const outcome = rowsGiven("one", "two");
    await backend.keep(mapping, input, outcome);
    expect(await backend.outcomeOf(mapping, input)).toEqual(keptOf(outcome));
    expect(await backend.outcomeOf(otherMapping, input)).toBeUndefined();
    expect(await backend.outcomeOf(mapping, otherInput)).toBeUndefined();
    expect(await backend.outcomeOf(input, mapping)).toBeUndefined();
  });

  it("gives back the rows in the order they were given, with a row given twice in both places", async () => {
    const backend = await openNew();
    const outcome = rowsGiven("two", "one", "two");
    await backend.keep(mapping, input, outcome);
    expect(await backend.outcomeOf(mapping, input)).toEqual(keptOf(outcome));
  });

  it("gives back an outcome with no rows, and one that is a failure", async () => {
    const backend = await openNew();
    await backend.keep(mapping, input, rowsGiven());
    await backend.keep(mapping, otherInput, thrown);
    expect(await backend.outcomeOf(mapping, input)).toEqual({ rows: [] });
    expect(await backend.outcomeOf(mapping, otherInput)).toEqual(thrown);
  });

  it("gives each outcome its own rows, where another has the same mapping or the same input", async () => {
    const backend = await openNew();
    const outcomes = [
      [mapping, input, rowsGiven("one", "two")],
      [otherMapping, input, rowsGiven("three")],
      [mapping, otherInput, rowsGiven("two")],
    ] as const;
    for (const [ofMapping, ofInput, outcome] of outcomes) await backend.keep(ofMapping, ofInput, outcome);
    for (const [ofMapping, ofInput, outcome] of outcomes)
      expect(await backend.outcomeOf(ofMapping, ofInput)).toEqual(keptOf(outcome));
  });

  it("gives the outcome last kept for a mapping and an input", async () => {
    const backend = await openNew();
    await backend.keep(mapping, input, rowsGiven("one", "two"));
    await backend.keep(mapping, input, thrown);
    expect(await backend.outcomeOf(mapping, input)).toEqual(thrown);
    const later = rowsGiven("three");
    await backend.keep(mapping, input, later);
    expect(await backend.outcomeOf(mapping, input)).toEqual(keptOf(later));
  });

  it("leaves what was kept before where a keep fails partway", async () => {
    const backend = await openNew();
    const earlier = rowsGiven("one");
    await backend.keep(mapping, input, earlier);
    const failure = new Error("cut short");
    const valuesCutShort = cutShort(new Map<string, FieldValue>([["length", 5]]), failure);
    const outcome = { rows: [givenRow("two", { length: 3 }), { ...givenRow("three"), valuesByField: valuesCutShort }] };
    await expect(backend.keep(mapping, input, outcome)).rejects.toBe(failure);
    expect(await backend.outcomeOf(mapping, input)).toEqual(keptOf(earlier));
    await expect(backend.keep(mapping, otherInput, outcome)).rejects.toBe(failure);
    expect(await backend.outcomeOf(mapping, otherInput)).toBeUndefined();
  });

  it("keeps the blobs and the rows apart, so that no row is given as a blob", async () => {
    const backend = await openNew();
    const blobs = blobsOf("a blob");
    await backend.put(blobs);
    await backend.keep(mapping, input, rowsGiven("a row"));
    expect(await backend.get(keptObjectOf("a row").link)).toBeUndefined();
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
    await expect(backend.keep(mapping, input, rowsGiven())).rejects.toThrow();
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
    await writer.keep(mapping, input, rowsGiven("one"));
    writer.close();
    expect(await openBlobsAt(path).outcomeOf(mapping, input)).toBeUndefined();
    const tables = openDatabaseAt(path).prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all();
    expect(tables).toEqual([{ name: "blobs" }]);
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
    await writer.keep(mapping, input, rowsGiven());
    writer.close();
    await Promise.all([access(files.blobsFile.path), access(files.keptOutcomesFile.path)]);
    const reader = open(files);
    expect(await listOf(reader.blobs())).toEqual([...blobs.keys()]);
    expect(await reader.outcomeOf(mapping, input)).toEqual({ rows: [] });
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
    await writer.keep(mapping, input, rowsGiven());
    writer.close();
    const countIn = (path: string, table: string) =>
      openDatabaseAt(path).prepare(`SELECT count(*) AS count FROM ${table}`).get()?.count;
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
    const outcome = rowsGiven("a row");
    await backend.keep(mapping, input, outcome);
    expect(await backend.outcomeOf(mapping, input)).toEqual(keptOf(outcome));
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
    const outcome = rowsGiven("one", "two");
    const writer = new SqliteBackend({ keptOutcomesFile: { path } });
    await writer.keep(mapping, input, outcome);
    await writer.keep(mapping, otherInput, thrown);
    writer.close();
    const reader = openKeptOutcomesAt(path);
    expect(await reader.outcomeOf(mapping, input)).toEqual(keptOf(outcome));
    expect(await reader.outcomeOf(mapping, otherInput)).toEqual(thrown);
  });

  it("gives what another backend open on the same file keeps, whatever blobs each holds", async () => {
    const path = await makeTemporaryPath();
    const [writer, reader] = [openKeptOutcomesAt(path), openKeptOutcomesAt(path)];
    await writer.put(blobsOf("one"));
    await writer.keep(mapping, input, rowsGiven("a row"));
    expect(await reader.outcomeOf(mapping, input)).toEqual(keptOf(rowsGiven("a row")));
    expect(await listOf(reader.blobs())).toEqual([]);
  });

  it("keeps the values of the rows where a statement selects the rows of a mapping and orders them", async () => {
    const path = await makeTemporaryPath();
    const writer = new SqliteBackend({ keptOutcomesFile: { path } });
    await writer.keep(mapping, input, {
      rows: [
        givenRow("of bytes", { kind: "letter", rank: utf8("last") }),
        givenRow("of a string", { kind: "letter", rank: "second" }),
        givenRow("of a number", { kind: "letter", rank: 2 }),
        givenRow("of another kind", { kind: "digit", rank: 1 }),
        givenRow("of no rank", { kind: "letter" }),
      ],
    });
    await writer.keep(mapping, otherInput, { rows: [givenRow("of a number", { kind: "letter", rank: 2 })] });
    await writer.keep(mapping, mapping, { rows: [givenRow("of a lower number", { kind: "letter", rank: -1 })] });
    await writer.keep(otherMapping, input, { rows: [givenRow("of another mapping", { kind: "letter", rank: 0 })] });
    writer.close();
    const rows = openDatabaseAt(path)
      .prepare(`
        SELECT DISTINCT given.row
        FROM outcome_rows given
        JOIN row_values kind ON kind.row = given.row AND kind.field = 'kind' AND kind.value = 'letter'
        LEFT JOIN row_values rank ON rank.row = given.row AND rank.field = 'rank'
        WHERE given.mapping = ?
        ORDER BY rank.value, given.row
      `)
      .all(mapping);
    expect(rows.map(({ row }) => row)).toEqual(
      ["of no rank", "of a lower number", "of a number", "of a string", "of bytes"].map((text) => linkOf(utf8(text))),
    );
  });

  it("keeps the results where a statement selects those of a mapping", async () => {
    const path = await makeTemporaryPath();
    const writer = new SqliteBackend({ keptOutcomesFile: { path } });
    await writer.keep(mapping, input, rowsGiven("one", "two"));
    await writer.keep(mapping, otherInput, thrown);
    await writer.keep(otherMapping, input, rowsGiven("three"));
    writer.close();
    const results = openDatabaseAt(path)
      .prepare(`
        SELECT link, bytes FROM objects
        WHERE link IN (SELECT success FROM outcome_rows WHERE mapping = :mapping)
          OR link IN (SELECT failure FROM outcomes WHERE mapping = :mapping)
        ORDER BY link
      `)
      .all({ mapping });
    const kept = [givenRow("one").success, givenRow("two").success, thrown.failure];
    expect(results).toEqual(kept.sort((a, b) => (a.link < b.link ? -1 : 1)));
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
    openDatabaseAt(path).prepare("UPDATE blobs SET bytes = ? WHERE link = ?").run(utf8("changed"), note.link);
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
    const inputsBySuccess = new Map<Link<unknown>, Link<unknown>>();
    for await (const { data } of rows.results.rowsOf(successSchema))
      inputsBySuccess.set(data.output.link, data.input.link);
    return { texts, failures, inputsBySuccess };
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
    const textOf = (text: string) => encodeObject(textSchema, { text }).link;
    expect(read).toEqual({
      texts: ["hello", "hi"],
      failures: ["no text"],
      inputsBySuccess: new Map([
        [textOf("hello"), note.link],
        [textOf("hi"), reply.link],
      ]),
    });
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

  it("keeps a number and a string of a row as they are, a link of a field of links as its string, and any other value as bytes", async () => {
    const files = {
      blobsFile: { path: await makeTemporaryPath() },
      keptOutcomesFile: { path: await makeTemporaryPath() },
    };
    await writeNotes(files.blobsFile.path);
    const summarySchema = schema("Summary", {
      length: integer(),
      text: string(),
      note: link(),
      isLong: boolean(),
      words: array(string()),
    });
    const summaries = indexOver(heldBlobs, summarySchema, "summaries", ({ link }) =>
      link === note.link
        ? [{ length: 5, text: "hello", note: new LinkValue(link), isLong: false, words: ["hello"] }]
        : [],
    );
    const backend = new SqliteBackend(files);
    const rows = await listOf(summaries.boundTo(await new Store(backend).snapshot()));
    backend.close();
    const database = openDatabaseAt(files.keptOutcomesFile.path);
    const values = database
      .prepare("SELECT field, value FROM row_values WHERE row = ? ORDER BY field")
      .all(...rows.map(({ link }) => link));
    expect(
      values.map(({ field, value }) => ({
        field,
        value: value instanceof Uint8Array ? objectFormat.decode(value) : value,
      })),
    ).toEqual([
      { field: "isLong", value: new ObjectValue(summarySchema.link, { isLong: false }) },
      { field: "length", value: 5 },
      { field: "note", value: note.link },
      { field: "text", value: "hello" },
      { field: "words", value: new ObjectValue(summarySchema.link, { words: ["hello"] }) },
    ]);
    const rowsOfTheirInput = database
      .prepare(`
        SELECT given.row
        FROM outcome_rows given
        JOIN row_values note ON note.row = given.row AND note.field = 'note' AND note.value = given.input
      `)
      .all();
    expect(rowsOfTheirInput).toEqual(rows.map(({ link }) => ({ row: link })));
  });

  it("keeps a link of a field of any value apart from a string of its text, and a statement orders the two as orderedBy does", async () => {
    const files = {
      blobsFile: { path: await makeTemporaryPath() },
      keptOutcomesFile: { path: await makeTemporaryPath() },
    };
    const rankSchema = schema("Rank", { rank: any() });
    const rowOf = (rank: LinkValue<unknown> | string) => encodeObject(rankSchema, { rank });
    const [ofLink, ofItsText, ofOtherText] = [rowOf(new LinkValue(note.link)), rowOf(note.link), rowOf("zzz")];
    const backend = new SqliteBackend(files);
    const store = new Store(backend);
    await store.write({
      roots: [ofLink.link, ofItsText.link, ofOtherText.link],
      blobs: [note.bytes, ...anything.blobs, ofLink.bytes, ofItsText.bytes, ofOtherText.bytes, ...rankSchema.blobs],
    });
    const rows = await listOf(
      heldBlobs
        .rowsOf(rankSchema)
        .boundTo(await store.snapshot())
        .orderedBy("rank"),
    );
    backend.close();
    expect(rows.map(({ link }) => link)).toEqual([ofItsText.link, ofOtherText.link, ofLink.link]);
    const rowsBySql = openDatabaseAt(files.keptOutcomesFile.path)
      .prepare(`
        SELECT given.row
        FROM outcome_rows given
        JOIN row_values rank ON rank.row = given.row AND rank.field = 'rank'
        ORDER BY rank.value, given.row
      `)
      .all();
    expect(rowsBySql).toEqual(rows.map(({ link }) => ({ row: link })));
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
