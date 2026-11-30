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
  type KeptRow,
  type RowsQuery,
  SqliteBackend,
  type Steps,
  Store,
  type Stretch,
  successSchema,
} from "../src/index.ts";
import { nodeDatabases, type SqliteFiles } from "../src/node.ts";
import { heldLinksIn } from "./objects.ts";

const anything = schema("Anything", { text: string(), to: optional(link()) });
const utf8 = (text: string) => new TextEncoder().encode(text);
const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const object = (data: DataOf<typeof anything>) => encodeObject(anything, data);
const blobsOf = (...texts: string[]) => new Map(texts.map((text) => [linkOf(utf8(text)), utf8(text)]));
const [mapping, otherMapping] = [linkOf(utf8("mapping")), linkOf(utf8("other mapping"))];
const [input, otherInput] = [linkOf(utf8("input")), linkOf(utf8("other input"))];

const keptObjectOf = (text: string): KeptObject => ({ link: linkOf(utf8(text)), bytes: utf8(text) });
const successOf = (row: string) => `${row} was given`;

const keptRow = (row: string, values: Readonly<Record<string, FieldValue>> = {}): KeptRow => ({
  row: linkOf(utf8(row)),
  success: linkOf(utf8(successOf(row))),
  valuesByField: new Map(Object.entries(values)),
});

interface Given {
  readonly outcome: KeptOutcome;
  readonly objects: ReadonlyMap<Link<unknown>, Uint8Array>;
}

const rowsGiven = (...rows: string[]): Given => ({
  outcome: { rows: rows.map((row) => keptRow(row)) },
  objects: blobsOf(...rows.flatMap((row) => [row, successOf(row)])),
});

const rowsWithValues = (valuesByRow: Readonly<Record<string, Readonly<Record<string, FieldValue>>>>): Given => ({
  outcome: { rows: Object.entries(valuesByRow).map(([row, values]) => keptRow(row, values)) },
  objects: rowsGiven(...Object.keys(valuesByRow)).objects,
});

const thrown: Given = { outcome: { failure: linkOf(utf8("it threw")) }, objects: blobsOf("it threw") };

const keep = (backend: SqliteBackend, ofMapping: Link<unknown>, ofInput: Link<unknown>, { outcome, objects }: Given) =>
  backend.keep(ofMapping, ofInput, outcome, objects);

const stepsOf = (ofMapping: Link<unknown>, ...inputs: Link<unknown>[]): Steps => ({
  inputs: { of: "listed", links: inputs },
  mapping: ofMapping,
});

/** The rows and the results that a backend gives of one mapping and one input, where it keeps an outcome of the two. */
async function keptIn(backend: SqliteBackend, ofMapping: Link<unknown>, ofInput: Link<unknown>) {
  const steps = stepsOf(ofMapping, ofInput);
  if ((await backend.inputsLackingOutcome(steps)).length > 0) return undefined;
  return {
    rows: await backend.objectsOf({ of: "outcomeRows", steps }),
    results: await backend.objectsOf({ of: "results", rows: { of: "outcomeRows", steps } }),
  };
}

const rowsKept = (...rows: string[]) => ({
  rows: rows.map(keptObjectOf),
  results: rows.map((row) => keptObjectOf(successOf(row))),
});

const failureKept = { rows: [], results: [keptObjectOf("it threw")] };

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
  const backend = new SqliteBackend(nodeDatabases(files));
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

const heldLinksOf = async (backend: SqliteBackend): Promise<Link<unknown>[]> =>
  backend.linksOf({ of: "blobs", blobCount: await backend.blobCount() });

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

  it("gives the first so many blobs put, each once and in the order they were first put", async () => {
    const backend = await openNew();
    const [a, b, c] = [linkOf(utf8("a")), linkOf(utf8("b")), linkOf(utf8("c"))];
    await backend.put(blobsOf("a", "b"));
    await backend.put(blobsOf("c", "a"));
    expect(await backend.blobCount()).toBe(3);
    expect(await backend.linksOf({ of: "blobs", blobCount: 2 })).toEqual([a, b]);
    expect(await backend.linksOf({ of: "blobs", blobCount: 3 })).toEqual([a, b, c]);
  });

  it("leaves nothing of a put that fails partway", async () => {
    const backend = await openNew();
    const blobs = blobsOf("one", "two");
    const failure = new Error("cut short");
    await expect(backend.put(cutShort(blobs, failure))).rejects.toBe(failure);
    for (const link of blobs.keys()) expect(await backend.has(link)).toBe(false);
    expect(await heldLinksOf(backend)).toEqual([]);
  });

  it("counts a blob put after a put that fails partway right after those put before", async () => {
    const backend = await openNew();
    await backend.put(blobsOf("zero"));
    const failure = new Error("cut short");
    await expect(backend.put(cutShort(blobsOf("one", "two"), failure))).rejects.toBe(failure);
    await backend.put(blobsOf("three"));
    expect(await backend.linksOf({ of: "blobs", blobCount: 2 })).toEqual([linkOf(utf8("zero")), linkOf(utf8("three"))]);
  });

  it("gives back the rows and the results kept for a mapping and an input, and nothing for another of either", async () => {
    const backend = await openNew();
    await keep(backend, mapping, input, rowsGiven("one", "two"));
    expect(await keptIn(backend, mapping, input)).toEqual(rowsKept("one", "two"));
    expect(await keptIn(backend, otherMapping, input)).toBeUndefined();
    expect(await keptIn(backend, mapping, otherInput)).toBeUndefined();
    expect(await keptIn(backend, input, mapping)).toBeUndefined();
  });

  it("gives a row that was given twice once, where it was first given", async () => {
    const backend = await openNew();
    await keep(backend, mapping, input, rowsGiven("two", "one", "two"));
    expect(await keptIn(backend, mapping, input)).toEqual(rowsKept("two", "one"));
  });

  it("gives back an outcome with no rows, and one that is a failure", async () => {
    const backend = await openNew();
    await keep(backend, mapping, input, rowsGiven());
    await keep(backend, mapping, otherInput, thrown);
    expect(await keptIn(backend, mapping, input)).toEqual(rowsKept());
    expect(await keptIn(backend, mapping, otherInput)).toEqual(failureKept);
  });

  it("gives each outcome its own rows, where another has the same mapping or the same input", async () => {
    const backend = await openNew();
    const outcomes = [
      [mapping, input, ["one", "two"]],
      [otherMapping, input, ["three"]],
      [mapping, otherInput, ["two"]],
    ] as const;
    for (const [ofMapping, ofInput, rows] of outcomes) await keep(backend, ofMapping, ofInput, rowsGiven(...rows));
    for (const [ofMapping, ofInput, rows] of outcomes)
      expect(await keptIn(backend, ofMapping, ofInput)).toEqual(rowsKept(...rows));
  });

  it("gives the outcome last kept for a mapping and an input", async () => {
    const backend = await openNew();
    await keep(backend, mapping, input, rowsGiven("one", "two"));
    await keep(backend, mapping, input, thrown);
    expect(await keptIn(backend, mapping, input)).toEqual(failureKept);
    await keep(backend, mapping, input, rowsGiven("three"));
    expect(await keptIn(backend, mapping, input)).toEqual(rowsKept("three"));
  });

  it("leaves what was kept before where a keep fails partway", async () => {
    const backend = await openNew();
    await keep(backend, mapping, input, rowsGiven("one"));
    const failure = new Error("cut short");
    const valuesCutShort = cutShort(new Map<string, FieldValue>([["length", 5]]), failure);
    const cutOutcome = {
      outcome: { rows: [keptRow("two", { length: 3 }), { ...keptRow("three"), valuesByField: valuesCutShort }] },
      objects: rowsGiven("two", "three").objects,
    };
    await expect(keep(backend, mapping, input, cutOutcome)).rejects.toBe(failure);
    expect(await keptIn(backend, mapping, input)).toEqual(rowsKept("one"));
    await expect(keep(backend, mapping, otherInput, cutOutcome)).rejects.toBe(failure);
    expect(await keptIn(backend, mapping, otherInput)).toBeUndefined();
    expect(await backend.keptObjectAt(linkOf(utf8("two")))).toBeUndefined();
  });

  it("keeps the blobs and the rows apart, so that neither is given as the other", async () => {
    const backend = await openNew();
    const blobs = blobsOf("a blob");
    await backend.put(blobs);
    await keep(backend, mapping, input, rowsGiven("a row"));
    expect(await backend.get(keptObjectOf("a row").link)).toBeUndefined();
    expect(await heldLinksOf(backend)).toEqual([...blobs.keys()]);
    expect(await backend.keptObjectAt(keptObjectOf("a row").link)).toEqual(utf8("a row"));
    expect(await backend.keptObjectAt(keptObjectOf("a blob").link)).toBeUndefined();
  });

  it("gives what steps gave in the order of their inputs and of what the mapping gave of each", async () => {
    const backend = await openNew();
    await keep(backend, mapping, input, rowsGiven("b", "a"));
    await keep(backend, otherMapping, input, rowsGiven("c", "a"));
    await keep(backend, mapping, otherInput, rowsGiven("d", "b"));
    await keep(backend, otherMapping, otherInput, thrown);
    const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, otherInput, input) };
    const others: RowsQuery = { of: "outcomeRows", steps: stepsOf(otherMapping, otherInput, input) };
    expect(await backend.objectsOf(rows)).toEqual(["d", "b", "a"].map(keptObjectOf));
    expect(await backend.linksOf(rows)).toEqual(["d", "b", "a"].map((row) => linkOf(utf8(row))));
    expect(await backend.objectsOf({ of: "results", rows: { of: "rowsUnion", rows: [others, rows] } })).toEqual(
      ["it threw", ...["c", "a", "d", "b"].map(successOf)].map(keptObjectOf),
    );
  });

  it("gives the links of its blobs, and is not asked for their bytes as for those of what an outcome gave", async () => {
    const backend = await openNew();
    const blobs = blobsOf("one");
    await backend.put(blobs);
    expect(await backend.linksOf({ of: "blobs", blobCount: 1 })).toEqual([...blobs.keys()]);
    // @ts-expect-error The blobs of the store are kept apart from what the outcomes gave.
    await expect(backend.objectsOf({ of: "blobs", blobCount: 1 })).rejects.toThrow();
  });

  it("gives what the rows hold under a field, in the order the rows first hold them", async () => {
    const backend = await openNew();
    await keep(
      backend,
      mapping,
      input,
      rowsWithValues({ one: { to: "x", from: "y" }, two: { to: "z" }, three: { to: "x" }, four: {} }),
    );
    const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input) };
    expect(await backend.linksOf({ of: "linksAt", rows, field: "to" })).toEqual(["x", "z"]);
    expect(await backend.linksOf({ of: "linksAt", rows, field: "from" })).toEqual(["y"]);
    expect(await backend.linksOf({ of: "linksAt", rows, field: "other" })).toEqual([]);
  });

  it("gives those of the rows that hold a value under a field, in the order they have among them all", async () => {
    const backend = await openNew();
    await keep(
      backend,
      mapping,
      input,
      rowsWithValues({
        one: { size: 2, name: "a" },
        two: { size: 3, name: "a" },
        three: { size: 2, name: "b" },
        four: { size: "2", flag: utf8("2") },
        five: {},
      }),
    );
    const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input) };
    const where = (field: string, value: FieldValue, among: RowsQuery = rows): RowsQuery => ({
      of: "rowsWhere",
      rows: among,
      field,
      value,
    });
    const namesOf = async (query: RowsQuery) => (await backend.objectsOf(query)).map(({ bytes }) => textOf(bytes));
    expect(await namesOf(where("size", 2))).toEqual(["one", "three"]);
    expect(await namesOf(where("size", "2"))).toEqual(["four"]);
    expect(await namesOf(where("flag", utf8("2")))).toEqual(["four"]);
    expect(await namesOf(where("flag", "2"))).toEqual([]);
    expect(await namesOf(where("name", "a", where("size", 2)))).toEqual(["one"]);
    expect(await namesOf(where("other", 2))).toEqual([]);
    expect(await backend.countOf(where("size", 2))).toBe(2);
    expect(await backend.countOf(rows)).toBe(5);
  });

  it("gives the rows of several put together each once, where it first comes going through them in turn", async () => {
    const backend = await openNew();
    await keep(backend, mapping, input, rowsWithValues({ one: { size: 1 }, two: { size: 2 }, three: { size: 1 } }));
    await keep(backend, otherMapping, input, rowsGiven("four", "two"));
    const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input) };
    const others: RowsQuery = { of: "outcomeRows", steps: stepsOf(otherMapping, input) };
    const ofSizeOne: RowsQuery = { of: "rowsWhere", rows, field: "size", value: 1 };
    const union: RowsQuery = { of: "rowsUnion", rows: [others, ofSizeOne, rows] };
    expect((await backend.objectsOf(union)).map(({ bytes }) => textOf(bytes))).toEqual(["four", "two", "one", "three"]);
    expect(await backend.countOf(union)).toBe(4);
    expect(await backend.objectsOf({ of: "results", rows: union })).toEqual(
      ["four", "two", "one", "three"].map((row) => keptObjectOf(successOf(row))),
    );
  });

  it("gives every result of the steps behind rows that a value is asked of", async () => {
    const backend = await openNew();
    await keep(backend, mapping, input, rowsWithValues({ one: { size: 1 }, two: { size: 2 } }));
    await keep(backend, mapping, otherInput, thrown);
    const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input, otherInput) };
    expect(
      await backend.objectsOf({ of: "results", rows: { of: "rowsWhere", rows, field: "size", value: 1 } }),
    ).toEqual([successOf("one"), successOf("two"), "it threw"].map(keptObjectOf));
  });

  it("gives rows in the order of what they hold under fields: none, numbers, strings by code point, bytes, and then by their links", async () => {
    const backend = await openNew();
    const valuesByRow: Record<string, Record<string, FieldValue>> = {
      bytes: { rank: Uint8Array.of(0) },
      astral: { rank: "\u{1F600}" },
      highInPlane: { rank: "\uFF5E" },
      ten: { rank: 10 },
      nine: { rank: 9, group: "b" },
      alsoNine: { rank: 9, group: "a" },
      none: {},
      text: { rank: "10" },
    };
    await keep(backend, mapping, input, rowsWithValues(valuesByRow));
    const rows: RowsQuery = { of: "outcomeRows", steps: stepsOf(mapping, input) };
    const namesIn = async (by: readonly string[], stretch?: Stretch) =>
      (await backend.rowsInOrder({ rows, by }, stretch)).map(({ bytes }) => textOf(bytes));
    const byRank = ["none", "alsoNine", "nine", "ten", "text", "highInPlane", "astral", "bytes"];
    expect(await namesIn(["rank", "group"])).toEqual(byRank);
    const byLink = Object.keys(valuesByRow).sort((a, b) => (linkOf(utf8(a)) < linkOf(utf8(b)) ? -1 : 1));
    expect(await namesIn([])).toEqual(byLink);
    expect(await namesIn(["other"])).toEqual(byLink);
    expect(await namesIn(["rank", "group"], { start: 2, count: 3 })).toEqual(byRank.slice(2, 5));
    expect(await namesIn(["rank", "group"], { start: 6, count: 5 })).toEqual(byRank.slice(6));
    expect(await namesIn(["rank", "group"], { start: 8, count: 1 })).toEqual([]);
    expect(await namesIn(["rank", "group"], { start: 0, count: 0 })).toEqual([]);
    const ofNine: RowsQuery = { of: "rowsWhere", rows, field: "rank", value: 9 };
    expect((await backend.rowsInOrder({ rows: ofNine, by: ["group"] })).map(({ bytes }) => textOf(bytes))).toEqual([
      "alsoNine",
      "nine",
    ]);
  });

  it("gives what mappings gave of the blobs put, of the rows of another, of its results, and of what its rows link to", async () => {
    const backend = await openNew();
    await backend.put(blobsOf("a", "b", "c"));
    const [a, b, c] = [linkOf(utf8("a")), linkOf(utf8("b")), linkOf(utf8("c"))];
    await keep(backend, mapping, a, rowsWithValues({ one: { to: c } }));
    await keep(backend, mapping, b, thrown);
    await keep(backend, mapping, c, rowsGiven("unread"));
    await keep(backend, otherMapping, linkOf(utf8("one")), rowsGiven("of a row"));
    await keep(backend, otherMapping, linkOf(utf8("it threw")), rowsGiven("of a result"));
    await keep(backend, otherMapping, c, rowsGiven("of a linked blob"));
    const rows: RowsQuery = { of: "outcomeRows", steps: { inputs: { of: "blobs", blobCount: 2 }, mapping } };
    const rowsOf = (inputs: Steps["inputs"]) =>
      backend.objectsOf({ of: "outcomeRows", steps: { inputs, mapping: otherMapping } });
    expect(await backend.objectsOf(rows)).toEqual([keptObjectOf("one")]);
    expect(await rowsOf(rows)).toEqual([keptObjectOf("of a row")]);
    expect(await rowsOf({ of: "results", rows })).toEqual([keptObjectOf("of a result")]);
    expect(await rowsOf({ of: "linksAt", rows, field: "to" })).toEqual([keptObjectOf("of a linked blob")]);
  });

  it("gives the inputs that the mapping has no outcome of, in their order", async () => {
    const backend = await openNew();
    await keep(backend, mapping, input, rowsGiven());
    await keep(backend, otherMapping, input, thrown);
    await keep(backend, mapping, otherInput, rowsGiven("one"));
    const neitherInput = linkOf(utf8("neither input"));
    const inputs = { of: "listed", links: [neitherInput, input, otherInput] } as const;
    expect(await backend.inputsLackingOutcome({ inputs, mapping })).toEqual([neitherInput]);
    expect(await backend.inputsLackingOutcome({ inputs, mapping: otherMapping })).toEqual([neitherInput, otherInput]);
  });
});

describe("a SqliteBackend that is closed", () => {
  it("rejects every call", async () => {
    const backend = new SqliteBackend(nodeDatabases());
    backend.close();
    await expect(backend.get(input)).rejects.toThrow();
    await expect(backend.has(input)).rejects.toThrow();
    await expect(backend.put(blobsOf("one"))).rejects.toThrow();
    await expect(backend.blobCount()).rejects.toThrow();
    await expect(backend.keptObjectAt(input)).rejects.toThrow();
    await expect(backend.inputsLackingOutcome(stepsOf(mapping, input))).rejects.toThrow();
    await expect(backend.linksOf({ of: "blobs", blobCount: 1 })).rejects.toThrow();
    await expect(backend.objectsOf({ of: "outcomeRows", steps: stepsOf(mapping, input) })).rejects.toThrow();
    await expect(keep(backend, mapping, input, rowsGiven())).rejects.toThrow();
  });
});

describe("a SqliteBackend with its blobs in a file", () => {
  it("reads what was put before, when the file is opened again", async () => {
    const path = await makeTemporaryPath();
    const blobs = blobsOf("one", "two");
    const writer = new SqliteBackend(nodeDatabases({ blobsFile: { path } }));
    await writer.put(blobs);
    writer.close();
    const reader = openBlobsAt(path);
    for (const [link, bytes] of blobs) expect(await reader.get(link)).toEqual(bytes);
    expect(await heldLinksOf(reader)).toEqual([...blobs.keys()]);
  });

  it("reads what another backend open on the same file puts", async () => {
    const path = await makeTemporaryPath();
    const [writer, reader] = [openBlobsAt(path), openBlobsAt(path)];
    const one = utf8("one");
    await writer.put(new Map([[linkOf(one), one]]));
    expect(await reader.get(linkOf(one))).toEqual(one);
    expect(await heldLinksOf(reader)).toEqual([linkOf(one)]);
  });

  it("keeps none of its outcomes in the file", async () => {
    const path = await makeTemporaryPath();
    const writer = new SqliteBackend(nodeDatabases({ blobsFile: { path } }));
    await keep(writer, mapping, input, rowsGiven("one"));
    writer.close();
    expect(await keptIn(openBlobsAt(path), mapping, input)).toBeUndefined();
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
    const writer = new SqliteBackend(nodeDatabases(files));
    await writer.put(blobs);
    await keep(writer, mapping, input, rowsGiven());
    writer.close();
    await Promise.all([access(files.blobsFile.path), access(files.keptOutcomesFile.path)]);
    const reader = open(files);
    expect(await heldLinksOf(reader)).toEqual([...blobs.keys()]);
    expect(await keptIn(reader, mapping, input)).toEqual(rowsKept());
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

  it("opens both files in the working directory it is made in, where its databases were named in another", async () => {
    const folder = await makeTemporaryFolders();
    const workingDirectory = process.cwd();
    onTestFinished(() => process.chdir(workingDirectory));
    process.chdir(join(folder, "blobs"));
    const databases = nodeDatabases({ blobsFile: { path: "blobs.db" }, keptOutcomesFile: { path: "kept.db" } });
    process.chdir(join(folder, "kept"));
    const backend = new SqliteBackend(databases);
    onTestFinished(() => backend.close());
    await backend.put(blobsOf("one"));
    await keep(backend, mapping, input, rowsGiven());
    expect(await readdir(join(folder, "blobs"))).toEqual([]);
    expect((await readdir(join(folder, "kept"))).sort()).toEqual(["blobs.db", "kept.db"]);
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
    const writer = new SqliteBackend(nodeDatabases(files));
    await writer.put(blobsOf("one"));
    await keep(writer, mapping, input, rowsGiven());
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
    const writer = new SqliteBackend(nodeDatabases({ blobsFile: { path } }));
    await writer.put(blobs);
    writer.close();
    return path;
  }

  it("reads what was put before, and refuses a put", async () => {
    const blobs = blobsOf("one", "two");
    const reader = open({ blobsFile: { path: await pathOfBlobs(blobs), isReadOnly: true } });
    for (const [link, bytes] of blobs) expect(await reader.get(link)).toEqual(bytes);
    expect(await heldLinksOf(reader)).toEqual([...blobs.keys()]);
    await expect(reader.put(blobsOf("three"))).rejects.toThrow("readonly database");
  });

  it.each([
    { name: "in memory", keptOutcomesFileAt: () => undefined },
    { name: "in a file", keptOutcomesFileAt: (path: string) => ({ path }) },
  ])("keeps outcomes $name", async ({ keptOutcomesFileAt }) => {
    const keptOutcomesFile = keptOutcomesFileAt(await makeTemporaryPath());
    const blobsFile = { path: await pathOfBlobs(blobsOf("one")), isReadOnly: true };
    const backend = open(keptOutcomesFile === undefined ? { blobsFile } : { blobsFile, keptOutcomesFile });
    await keep(backend, mapping, input, rowsGiven("a row"));
    expect(await keptIn(backend, mapping, input)).toEqual(rowsKept("a row"));
  });

  it("takes the first so many of its blobs by their order, where their rowids skip some", async () => {
    const [a, b, c] = [linkOf(utf8("one")), linkOf(utf8("two")), linkOf(utf8("three"))];
    const path = await makeTemporaryPath();
    const database = new DatabaseSync(path);
    database.exec("CREATE TABLE blobs (link TEXT PRIMARY KEY, bytes BLOB NOT NULL)");
    const insert = database.prepare("INSERT INTO blobs (rowid, link, bytes) VALUES (?, ?, ?)");
    insert.run(1, a, utf8("one"));
    insert.run(2, b, utf8("two"));
    insert.run(7, c, utf8("three"));
    database.close();
    const reader = open({ blobsFile: { path, isReadOnly: true } });
    expect(await reader.blobCount()).toBe(3);
    expect(await reader.linksOf({ of: "blobs", blobCount: 3 })).toEqual([a, b, c]);
    expect(await reader.linksOf({ of: "blobs", blobCount: 2 })).toEqual([a, b]);
  });

  it("refuses a file that is missing, and does not make it", async () => {
    const path = await makeTemporaryPath();
    expect(() => new SqliteBackend(nodeDatabases({ blobsFile: { path, isReadOnly: true } }))).toThrow(
      "unable to open database",
    );
    await expect(access(path)).rejects.toThrow(/ENOENT/);
  });

  it("refuses a database without the blobs table and leaves its schema unchanged", async () => {
    const path = await makeTemporaryPath();
    const database = new DatabaseSync(path);
    onTestFinished(() => database.close());
    database.exec("CREATE TABLE notes (text TEXT)");
    expect(() => new SqliteBackend(nodeDatabases({ blobsFile: { path, isReadOnly: true } }))).toThrow(
      "no such table: store.blobs",
    );
    expect(database.prepare("SELECT name FROM sqlite_schema").all()).toEqual([{ name: "notes" }]);
  });
});

describe("a SqliteBackend with its outcomes in a file", () => {
  it("gives what was kept before, when the file is opened again", async () => {
    const path = await makeTemporaryPath();
    const writer = new SqliteBackend(nodeDatabases({ keptOutcomesFile: { path } }));
    await keep(writer, mapping, input, rowsGiven("one", "two"));
    await keep(writer, mapping, otherInput, thrown);
    writer.close();
    const reader = openKeptOutcomesAt(path);
    expect(await keptIn(reader, mapping, input)).toEqual(rowsKept("one", "two"));
    expect(await keptIn(reader, mapping, otherInput)).toEqual(failureKept);
  });

  it("gives what another backend open on the same file keeps, whatever blobs each holds", async () => {
    const path = await makeTemporaryPath();
    const [writer, reader] = [openKeptOutcomesAt(path), openKeptOutcomesAt(path)];
    await writer.put(blobsOf("one"));
    await keep(writer, mapping, input, rowsGiven("a row"));
    expect(await keptIn(reader, mapping, input)).toEqual(rowsKept("a row"));
    expect(await heldLinksOf(reader)).toEqual([]);
  });

  it("keeps the values of the rows where a statement selects the rows of a mapping and orders them", async () => {
    const path = await makeTemporaryPath();
    const writer = new SqliteBackend(nodeDatabases({ keptOutcomesFile: { path } }));
    const letters = rowsWithValues({
      "of bytes": { kind: "letter", rank: utf8("last") },
      "of a string": { kind: "letter", rank: "second" },
      "of a number": { kind: "letter", rank: 2 },
      "of another kind": { kind: "digit", rank: 1 },
      "of no rank": { kind: "letter" },
    });
    await keep(writer, mapping, input, letters);
    await keep(writer, mapping, otherInput, rowsWithValues({ "of a number": { kind: "letter", rank: 2 } }));
    await keep(writer, mapping, mapping, rowsWithValues({ "of a lower number": { kind: "letter", rank: -1 } }));
    await keep(writer, otherMapping, input, rowsWithValues({ "of another mapping": { kind: "letter", rank: 0 } }));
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
    const writer = new SqliteBackend(nodeDatabases({ keptOutcomesFile: { path } }));
    await keep(writer, mapping, input, rowsGiven("one", "two"));
    await keep(writer, mapping, otherInput, thrown);
    await keep(writer, otherMapping, input, rowsGiven("three"));
    writer.close();
    const results = openDatabaseAt(path)
      .prepare(`
        SELECT link, bytes FROM objects
        WHERE link IN (SELECT success FROM outcome_rows WHERE mapping = :mapping)
          OR link IN (SELECT failure FROM outcomes WHERE mapping = :mapping)
        ORDER BY link
      `)
      .all({ mapping });
    const kept = [successOf("one"), successOf("two"), "it threw"].map(keptObjectOf);
    expect(results).toEqual(kept.sort((a, b) => (a.link < b.link ? -1 : 1)));
  });

  it("keeps none of its blobs in the file", async () => {
    const path = await makeTemporaryPath();
    const writer = new SqliteBackend(nodeDatabases({ keptOutcomesFile: { path } }));
    await writer.put(blobsOf("one"));
    writer.close();
    expect(await heldLinksOf(openKeptOutcomesAt(path))).toEqual([]);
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
    expect(await heldLinksIn(reader)).toEqual(await heldLinksIn(writer));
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
    const backend = new SqliteBackend(nodeDatabases({ blobsFile: { path } }));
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
    const backend = new SqliteBackend(nodeDatabases(files));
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
    const backend = new SqliteBackend(nodeDatabases(files));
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
    const backend = new SqliteBackend(nodeDatabases(files));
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
    const backend = new SqliteBackend(nodeDatabases(files));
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
