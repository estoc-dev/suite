import {
  type EncodedObject,
  encodeObject,
  encodeSchema,
  type Link,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
  readObject,
  rootSchema,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import { array, type DataOf, integer, link, optional, schema, string } from "@estoc/schema";
import { type Batch, BlobsBackend, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  ascending,
  CollectionQueryable,
  collectionOf,
  heldBlobs,
  heldObjectsOf,
  type Index,
  type OrderedRowData,
  recordedStatements,
  type Source,
  type UniformCollection,
} from "../src/index.ts";
import {
  failuresOf,
  functionGiving,
  functionsMade,
  heldLinksIn,
  indexOverObjects,
  indexOverRows,
  recordedStatementsIn,
} from "./objects.ts";

const fields = {
  names: array(string()),
  name: optional(string()),
  n: optional(integer()),
  number: optional(string()),
  of: optional(link()),
  attachments: array(link()),
  card: optional(link()),
  about: optional(link()),
  shared: optional(link()),
};
const note = schema("Note", fields);
const tag = schema("Tag", fields);
type Entry = DataOf<typeof note>;
type DefaultedField = "names" | "attachments";
const entryOf = (written: Schema<Entry>, data: Omit<Entry, DefaultedField> & Partial<Pick<Entry, DefaultedField>>) =>
  encodeObject(written, { names: [], attachments: [], ...data });
const schemas = [note, tag].flatMap(({ blobs }) => blobs);
const named = schema("Named", { name: string() });
type Named = DataOf<typeof named>;
type NameIndex = Index<Named>;
const namedOf = ({ data }: { readonly data: Entry }): Named[] => data.names.map((name) => ({ name }));

const noteNames: NameIndex = indexOverObjects(recordedStatements, note, named, namedOf);

const rowDataOf = async <F extends ValueMap>(source: Source, rows: UniformCollection<F>): Promise<F[]> =>
  (await source.rowsOf(rows)).map(({ data }) => data);

const dataInOrder = async <F extends ValueMap>(source: Source, orderedRows: UniformCollection<OrderedRowData<F>>) =>
  (await source.rowsInOrderOf(orderedRows)).map(({ data }) => data);

const namesOf = async (source: Source, rows: UniformCollection<Named>) =>
  (await dataInOrder(source, rows.orderedBy(ascending("name")))).map(({ name }) => name);

const backendGetting = (
  get: (link: Link<unknown>, readStoredBytes: () => Promise<Uint8Array | undefined>) => Promise<Uint8Array | undefined>,
): BlobsBackend =>
  new (class extends BlobsBackend {
    override get(link: Link<unknown>) {
      return get(link, () => super.get(link));
    }
  })(memoryDatabase());

const backendNoting = (requestedLinks: Link<unknown>[]): BlobsBackend =>
  backendGetting((link, readStoredBytes) => {
    requestedLinks.push(link);
    return readStoredBytes();
  });

const newQueryable = (backend = new BlobsBackend(memoryDatabase())) =>
  new CollectionQueryable(new Store(backend), functionsMade());

interface KeptObject {
  readonly link: Link<EncodedObject>;
  readonly bytes: Uint8Array;
}

const batchOf = (objects: readonly KeptObject[], blobs: Iterable<Uint8Array> = []): Batch => ({
  roots: objects.map(({ link }) => link),
  blobs: [...objects.map(({ bytes }) => bytes), ...blobs],
});

async function recordIn(
  queryable: CollectionQueryable,
  objects: readonly KeptObject[],
  blobs?: Iterable<Uint8Array>,
): Promise<void> {
  await queryable.store.commit({ statements: objects.map(({ link }) => link), blobs: batchOf(objects, blobs).blobs });
}

describe("an index over records", () => {
  it("holds the rows of the objects that its records link to, of the schemas it reads", async () => {
    const queryable = newQueryable();
    const unlistedNote = entryOf(note, { names: ["unlisted"] });
    await recordIn(
      queryable,
      [entryOf(note, { names: ["b", "a"] }), entryOf(tag, { names: ["tag"], of: new LinkValue(unlistedNote.link) })],
      [unlistedNote.bytes, ...schemas],
    );
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), noteNames)).toEqual(["a", "b"]);
  });

  it("holds a row once, however many objects give it", async () => {
    const queryable = newQueryable();
    await recordIn(
      queryable,
      [entryOf(note, { names: ["a"], n: 1 }), entryOf(note, { names: ["a", "a"], n: 2 })],
      schemas,
    );
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), noteNames)).toEqual(["a"]);
  });

  describe("with its rows ordered by some of their fields", () => {
    const entry = schema("Entry", { name: string(), n: optional(integer()), of: optional(link()) });
    type EntryData = DataOf<typeof entry>;

    async function rowsOfEntries(entries: readonly EntryData[], linkedObjects: readonly KeptObject[] = []) {
      const rows = indexOverObjects(recordedStatements, note, entry, () => entries);
      const queryable = newQueryable();
      const attachments = linkedObjects.map(({ link }) => new LinkValue(link));
      await recordIn(queryable, [entryOf(note, { attachments })], batchOf(linkedObjects, schemas).blobs);
      return { snapshot: queryable.sourceAt(await queryable.store.snapshot()), rows };
    }

    it("gives a row that leaves a field out before those that hold any value, and numbers in their order", async () => {
      const entries = [{ name: "b", n: 2 }, { name: "a", n: 10 }, { name: "a", n: 9 }, { name: "a" }, { name: "ab" }];
      const { snapshot, rows } = await rowsOfEntries(entries);
      expect(await dataInOrder(snapshot, rows.orderedBy(ascending("name"), ascending("n")))).toEqual([
        { name: "a" },
        { name: "a", n: 9 },
        { name: "a", n: 10 },
        { name: "ab" },
        { name: "b", n: 2 },
      ]);
    });

    it("orders links by their bytes, and rows that hold the same link by their own links, whatever their other fields", async () => {
      const linkedObjects = ["x", "y", "z"].map((name) => entryOf(note, { name }));
      const links = linkedObjects.map(({ link }) => link).sort();
      const names = ["d", "c", "b", "a"];
      const entries = links.flatMap((link) => names.map((name) => ({ name, of: new LinkValue(link) })));
      const { snapshot, rows } = await rowsOfEntries(entries, linkedObjects);
      const inOrder = await snapshot.rowsInOrderOf(rows.orderedBy(ascending("of")));
      expect(inOrder.map(({ data }) => data.of?.link)).toEqual(links.flatMap((link) => names.map(() => link)));
      const inOrderOfLinks = links.flatMap((link) =>
        inOrder
          .filter(({ data }) => data.of?.link === link)
          .map((row) => row.link)
          .toSorted(),
      );
      expect(inOrder.map((row) => row.link)).toEqual(inOrderOfLinks);
      // why: were the rows of one link in the order of their names, an order by those would pass as well.
      expect(inOrder.map(({ data }) => data.name)).not.toEqual(links.flatMap(() => names.toSorted()));
    });

    it.each(["constructor", "__proto__"])(
      "puts a row that leaves out a field named %s before those that hold one",
      async (field) => {
        const labeled = schema("Labeled", { id: string(), [field]: optional(string()) });
        const entries = [{ id: "with", [field]: "a" }, { id: "without" }];
        const labeledRows = indexOverObjects(recordedStatements, note, labeled, () => entries);
        const queryable = newQueryable();
        await recordIn(queryable, [entryOf(note, {})], schemas);
        const rows = labeledRows.orderedBy(ascending(field));
        expect(
          (await dataInOrder(queryable.sourceAt(await queryable.store.snapshot()), rows)).map(({ id }) => id),
        ).toEqual(["without", "with"]);
      },
    );

    it("orders strings by their code points", async () => {
      const entries = [{ name: "\u{1F600}" }, { name: "\uFF5E" }, { name: "a" }];
      const { snapshot, rows } = await rowsOfEntries(entries);
      expect((await dataInOrder(snapshot, rows.orderedBy(ascending("name")))).map(({ name }) => name)).toEqual([
        "a",
        "\uFF5E",
        "\u{1F600}",
      ]);
    });

    it("gives the rows whose indexes are within a range, and fewer where it holds no more", async () => {
      const { snapshot, rows } = await rowsOfEntries(["c", "a", "e", "b", "d"].map((name) => ({ name })));
      const namesWithin = async (start: number, end: number) =>
        (await dataInOrder(snapshot, rows.orderedBy(ascending("name")).rowsWithin("index", start, end))).map(
          ({ name }) => name,
        );
      expect(await namesWithin(1, 3)).toEqual(["b", "c"]);
      expect(await namesWithin(3, 8)).toEqual(["d", "e"]);
      expect(await namesWithin(5, 6)).toEqual([]);
      expect(await namesWithin(0, 0)).toEqual([]);
      expect(await namesWithin(-3, 1)).toEqual(["a"]);
      expect(await namesWithin(2, Number.MAX_SAFE_INTEGER)).toEqual(["c", "d", "e"]);
      expect(await namesWithin(Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)).toEqual(["a", "b", "c", "d", "e"]);
    });

    it("is by sixty-four fields, the last of which alone tells its rows apart", async () => {
      const names = Array.from({ length: 64 }, (_, at) => `field${at}`);
      const wide = schema("Wide", Object.fromEntries(names.map((name) => [name, integer()])));
      const entries = [3, 1, 4, 2].map((last) =>
        Object.fromEntries(names.map((name, at) => [name, at === 63 ? last : 0])),
      );
      const wideRows = indexOverObjects(recordedStatements, note, wide, () => entries);
      const queryable = newQueryable();
      await recordIn(queryable, [entryOf(note, {})], schemas);
      const snapshot = queryable.sourceAt(await queryable.store.snapshot());
      const rows = wideRows.orderedBy(...names.map(ascending));
      const byLink = entries.map((each) => encodeObject(wide, each)).sort((a, b) => (a.link < b.link ? -1 : 1));
      expect(byLink.map(({ data }) => data.field63)).not.toEqual([1, 2, 3, 4]);
      expect((await dataInOrder(snapshot, rows)).map(({ field63 }) => field63)).toEqual([1, 2, 3, 4]);
      expect((await dataInOrder(snapshot, rows.rowsWithin("index", 0, 1))).map(({ field63 }) => field63)).toEqual([1]);
    });

    it.each([
      [0.5, 1],
      [0, Number.NaN],
      [0, 2 ** 53],
      [-(2 ** 53), 1],
    ])(
      "is not declared within a range from %s to %s, which are not both integers that an object holds",
      async (start, end) => {
        const { rows } = await rowsOfEntries([{ name: "a" }]);
        expect(() => rows.orderedBy(ascending("name")).rowsWithin("index", start, end)).toThrow(
          "a range is from one integer to another",
        );
      },
    );

    it("is by fields of its rows, and by their links where none is asked for", async () => {
      const { snapshot, rows } = await rowsOfEntries(["d", "c", "b", "a"].map((name) => ({ name })));
      const inOrder = await snapshot.rowsInOrderOf(rows.orderedBy());
      const links = inOrder.map(({ link }) => link);
      expect(links).toEqual(links.toSorted());
      // why: were the names of these rows in the order of their links, an order by names would pass as well.
      expect(inOrder.map(({ data }) => data.name)).not.toEqual(["a", "b", "c", "d"]);
      // @ts-expect-error: the rows have no field of that name.
      expect(() => rows.orderedBy(ascending("title"))).toThrow("a row of Entry has no field title");
    });
  });

  it("gives its rows the blobs of an object's closure, and no other blob that the store holds", async () => {
    const [inside, outside] = [entryOf(tag, { name: "inside" }), entryOf(tag, { name: "outside" })];
    const givenNames = indexOverObjects(recordedStatements, note, named, async function* (_, reader) {
      for (const { link, data } of [inside, outside])
        if ((await reader.get(link)) !== undefined && data.name !== undefined) yield { name: data.name };
    });
    const queryable = newQueryable();
    await recordIn(queryable, [entryOf(note, { card: new LinkValue(inside.link) })], [inside.bytes, ...schemas]);
    await queryable.store.commit(batchOf([outside]));
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), givenNames)).toEqual(["inside"]);
  });

  it("gives rows that depend on an object's closure", async () => {
    const cardNames = indexOverObjects(recordedStatements, note, named, async function* ({ data }, reader) {
      if (data.card === undefined) return;
      const { name } = (await readObject(reader, data.card.link, tag)).data;
      if (name !== undefined) yield { name };
    });
    const cards = ["Bob", "Alice"].map((name) => entryOf(tag, { name }));
    const queryable = newQueryable();
    await recordIn(
      queryable,
      cards.map(({ link }) => entryOf(note, { card: new LinkValue(link) })),
      [...cards.map(({ bytes }) => bytes), ...schemas],
    );
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), cardNames)).toEqual(["Alice", "Bob"]);
  });

  it("holds the rows of each index that it is a union of, each row once", async () => {
    const noteOrTagNames = noteNames.union(indexOverObjects(recordedStatements, tag, named, namedOf));
    const queryable = newQueryable();
    await recordIn(queryable, [entryOf(note, { names: ["a", "b"] }), entryOf(tag, { names: ["b", "c"] })], schemas);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), noteOrTagNames)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });
});

describe("an index whose rows read a blob of a recorded object's closure", () => {
  const about = entryOf(note, { names: ["a"] });
  const record = entryOf(note, { about: new LinkValue(about.link) });
  const aboutNamesNoting = (givenObjects: Link<unknown>[]) =>
    indexOverObjects(recordedStatements, note, named, async function* ({ link, data }, reader) {
      givenObjects.push(link);
      if (data.about !== undefined) yield* namedOf(await readObject(reader, data.about.link, note));
    });

  async function queryableFailingToRead(readAbout: () => Promise<Uint8Array | undefined>) {
    const readOverride: { get?: () => Promise<Uint8Array | undefined> } = {};
    const backend = new (class extends BlobsBackend {
      override get(link: Link<unknown>): Promise<Uint8Array | undefined> {
        return link === about.link && readOverride.get !== undefined ? readOverride.get() : super.get(link);
      }
    })(memoryDatabase());
    const queryable = newQueryable(backend);
    await recordIn(queryable, [record], [about.bytes, ...schemas]);
    // why: the Records are read before `about` fails, so the failure comes where the closure of `record` is read.
    await recordedStatementsIn(queryable);
    readOverride.get = readAbout;
    return { queryable, readOverride };
  }

  it("is not filled when the store throws for the blob, before its rows are given the object, and a later reading reads the object", async () => {
    const readError = new Error("the disk is gone");
    const givenObjects: Link<unknown>[] = [];
    const aboutNames = aboutNamesNoting(givenObjects);
    const { queryable, readOverride } = await queryableFailingToRead(() => Promise.reject(readError));
    await expect(rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), aboutNames)).rejects.toBe(readError);
    expect(givenObjects).toEqual([]);
    delete readOverride.get;
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), aboutNames)).toEqual(["a"]);
    expect(givenObjects).toEqual([record.link]);
  });

  it("is not filled when the store does not hold the blob, before its rows are given the object", async () => {
    const givenObjects: Link<unknown>[] = [];
    const aboutNames = aboutNamesNoting(givenObjects);
    const { queryable } = await queryableFailingToRead(async () => undefined);
    await expect(rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), aboutNames)).rejects.toThrow(
      `${record.link} is read of a store that gives no blob for ${about.link} of its closure`,
    );
    expect(givenObjects).toEqual([]);
  });
});

describe("an index that fails on something it reads", () => {
  const [unreadable, readable] = [entryOf(note, { names: ["unreadable"] }), entryOf(note, { names: ["a"] })];
  const readError = new Error("does not read");
  const readableNamedOf = (object: { readonly data: Entry }) => {
    const rows = namedOf(object);
    if (rows[0]?.name === "unreadable") throw readError;
    return rows;
  };
  const readableNames: NameIndex = indexOverObjects(recordedStatements, note, named, readableNamedOf);
  const upperNamesOf = (index: NameIndex): NameIndex =>
    indexOverRows(index, named, ({ data }) => [{ name: data.name.toUpperCase() }]);

  async function queryableRecording(...objects: readonly KeptObject[]) {
    const queryable = newQueryable();
    await recordIn(queryable, objects, schemas);
    return queryable;
  }

  it("gives the rows of what else it reads, and has a failure of what it threw on with the message", async () => {
    const queryable = await queryableRecording(unreadable, readable);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), readableNames)).toEqual(["a"]);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), readableNames)).toEqual([
      { input: unreadable.link, error: "does not read" },
    ]);
  });

  it("has the text of what was thrown as the error, where that is not an Error", async () => {
    const index = indexOverObjects(recordedStatements, note, named, () => {
      throw 7;
    });
    const queryable = await queryableRecording(readable);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual([
      { input: readable.link, error: "7" },
    ]);
  });

  it("fails on a recorded object when the data of a row does not fit its schema", async () => {
    const index = indexOverObjects(recordedStatements, note, named, (object) =>
      object.data.names[0] === "unreadable" ? [{ name: 1 as unknown as string }] : namedOf(object),
    );
    const queryable = await queryableRecording(unreadable, readable);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual(["a"]);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual([
      { input: unreadable.link, error: expect.stringContaining("#/name: not a string") },
    ]);
  });

  it("keeps no row that its rows gave of something before they threw on it", async () => {
    const index = indexOverObjects(recordedStatements, note, named, function* (object) {
      yield* namedOf(object);
      readableNamedOf(object);
    });
    const queryable = await queryableRecording(unreadable, readable);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual(["a"]);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual([
      { input: unreadable.link, error: "does not read" },
    ]);
  });

  it("does not read again what it failed on, and reads what is listed after it", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const queryable = newQueryable(backendNoting(requestedLinks));
    await recordIn(queryable, [readable], schemas);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), readableNames)).toEqual([]);
    await recordIn(queryable, [unreadable]);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), readableNames)).toHaveLength(1);
    requestedLinks.length = 0;
    await recordIn(queryable, [entryOf(note, { names: ["b"] })]);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), readableNames)).toEqual(["a", "b"]);
    expect(requestedLinks).not.toContain(unreadable.link);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), readableNames)).toHaveLength(1);
  });

  it("has no failure where the store failed to give what its rows read, and a later reading reads that again", async () => {
    const about = entryOf(note, { names: ["a"] });
    const record = entryOf(note, { about: new LinkValue(about.link) });
    const aboutNames = indexOverObjects(recordedStatements, note, named, async function* ({ data }, reader) {
      if (data.about !== undefined) yield* namedOf(await readObject(reader, data.about.link, note));
    });
    const diskError = new Error("the disk is gone");
    let isGone = false;
    const queryable = newQueryable(
      backendGetting((link, readStoredBytes) =>
        isGone && link === about.link ? Promise.reject(diskError) : readStoredBytes(),
      ),
    );
    await recordIn(queryable, [record], [about.bytes, ...schemas]);
    isGone = true;
    await expect(rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), aboutNames)).rejects.toBe(diskError);
    isGone = false;
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), aboutNames)).toEqual(["a"]);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), aboutNames)).toEqual([]);
  });

  describe("read by another index", () => {
    it("has its failure among its own results, and not among those of that index, which is read as it is", async () => {
      const upperNames = upperNamesOf(readableNames);
      const queryable = await queryableRecording(unreadable, readable);
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), upperNames)).toEqual(["A"]);
      expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), upperNames)).toEqual([]);
      expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), readableNames)).toEqual([
        { input: unreadable.link, error: "does not read" },
      ]);
    });

    it("gives that index, as a failure of its own, the row that its rows throw on", async () => {
      const index = indexOverRows(noteNames, named, ({ data }) => {
        if (data.name === "unreadable") throw readError;
        return [data];
      });
      const queryable = await queryableRecording(unreadable, readable);
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual(["a"]);
      expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual([
        { input: encodeObject(named, { name: "unreadable" }).link, error: "does not read" },
      ]);
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), noteNames)).toEqual([
        "a",
        "unreadable",
      ]);
    });
  });
});

describe("an index over records, read of a later snapshot", () => {
  const [first, second] = [entryOf(note, { names: ["a"] }), entryOf(note, { names: ["b"] })];

  it("reads only the objects recorded since the last reading", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const queryable = newQueryable(backendNoting(requestedLinks));
    await recordIn(queryable, [first], schemas);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), noteNames)).toEqual(["a"]);
    await recordIn(queryable, [second]);
    requestedLinks.length = 0;
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), noteNames)).toEqual(["a", "b"]);
    expect(requestedLinks).toContain(second.link);
    expect(requestedLinks).not.toContain(first.link);
  });

  it("holds the rows of all the recorded objects for another index", async () => {
    const tagNames = indexOverObjects(recordedStatements, tag, named, namedOf);
    const queryable = newQueryable();
    await recordIn(queryable, [first, entryOf(tag, { names: ["t"] })], schemas);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), noteNames)).toEqual(["a"]);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).toEqual(["t"]);
  });

  it("takes in the objects that are recorded through another store on the same backend", async () => {
    const backend = new BlobsBackend(memoryDatabase());
    const [queryable, other] = [newQueryable(backend), new Store(backend)];
    await recordIn(queryable, [first], schemas);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), noteNames)).toEqual(["a"]);
    await other.commit({ statements: [second.link], blobs: batchOf([second]).blobs });
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), noteNames)).toEqual(["a", "b"]);
  });

  it("gives the same rows to readings that overlap", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [first, second], schemas);
    const snapshots = (await Promise.all([queryable.store.snapshot(), queryable.store.snapshot()])).map((snapshot) =>
      queryable.sourceAt(snapshot),
    );
    expect(await Promise.all(snapshots.map((snapshot) => namesOf(snapshot, noteNames)))).toEqual([
      ["a", "b"],
      ["a", "b"],
    ]);
  });

  it("goes on from the last reading that went through, after one that fails", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const diskError = new Error("the disk is gone");
    let isGone = false;
    const queryable = newQueryable(
      backendGetting((link, readStoredBytes) => {
        if (isGone) return Promise.reject(diskError);
        requestedLinks.push(link);
        return readStoredBytes();
      }),
    );
    await recordIn(queryable, [first], schemas);
    await rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), noteNames);
    await recordIn(queryable, [second]);
    isGone = true;
    await expect(rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), noteNames)).rejects.toBe(diskError);
    isGone = false;
    requestedLinks.length = 0;
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), noteNames)).toEqual(["a", "b"]);
    expect(requestedLinks).not.toContain(first.link);
  });
});

describe("the rows of an index", () => {
  const counted = schema("Counted", { name: string(), n: integer() });
  const countedOf = ({ data: { name, n } }: { readonly data: Entry }) =>
    name === undefined || n === undefined ? [] : [{ name, n }];
  const countedNotes = indexOverObjects(recordedStatements, note, counted, countedOf);
  const [first, second, third] = [
    entryOf(note, { name: "a", n: 3 }),
    entryOf(note, { name: "c", n: 1 }),
    entryOf(note, { name: "b", n: 2 }),
  ];
  const sortedNamesOf = async (source: Source, rows: UniformCollection<DataOf<typeof counted>>) =>
    (await dataInOrder(source, rows.orderedBy(ascending("name")))).map(({ name }) => name);
  const sortedCountsOf = async (source: Source, rows: UniformCollection<DataOf<typeof counted>>) =>
    (await dataInOrder(source, rows.orderedBy(ascending("n")))).map(({ n }) => n);

  it("are each given once when read", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [first, second, third], schemas);
    const names = (await rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), countedNotes)).map(
      ({ name }) => name,
    );
    expect(names.sort()).toEqual(["a", "b", "c"]);
  });

  it("are counted, all of them and those of them that hold a value", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [first, second, third], schemas);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    expect(await snapshot.memberCountOf(countedNotes)).toBe(3);
    expect(await snapshot.memberCountOf(countedNotes.rowsWhere("n", 2))).toBe(1);
    expect(await snapshot.memberCountOf(countedNotes.rowsWhere("n", 4))).toBe(0);
  });

  it("are the same in each order", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [first, second, third], schemas);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    expect(await dataInOrder(snapshot, countedNotes.orderedBy(ascending("name")))).toEqual([
      { name: "a", n: 3 },
      { name: "b", n: 2 },
      { name: "c", n: 1 },
    ]);
    expect(await dataInOrder(snapshot, countedNotes.orderedBy(ascending("n")))).toEqual([
      { name: "c", n: 1 },
      { name: "b", n: 2 },
      { name: "a", n: 3 },
    ]);
  });

  it("are put in each order with the rows given since an earlier reading", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [first], schemas);
    expect(await sortedNamesOf(queryable.sourceAt(await queryable.store.snapshot()), countedNotes)).toEqual(["a"]);
    await recordIn(queryable, [second]);
    expect(await sortedCountsOf(queryable.sourceAt(await queryable.store.snapshot()), countedNotes)).toEqual([1, 3]);
    await recordIn(queryable, [third]);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    expect(await sortedNamesOf(snapshot, countedNotes)).toEqual(["a", "b", "c"]);
    expect(await sortedCountsOf(snapshot, countedNotes)).toEqual([1, 2, 3]);
  });

  it("keep to their snapshot, in an order asked for after a later one gave more", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [first], schemas);
    const earlier = queryable.sourceAt(await queryable.store.snapshot());
    await recordIn(queryable, [second]);
    expect(await sortedNamesOf(queryable.sourceAt(await queryable.store.snapshot()), countedNotes)).toEqual(["a", "c"]);
    expect(await sortedNamesOf(earlier, countedNotes)).toEqual(["a"]);
  });
});

describe("an index", () => {
  it("says the schema of its rows", () => {
    expect(noteNames.rowSchema).toBe(named);
  });
});

describe("an index over blobs", () => {
  const tagNames: NameIndex = indexOverObjects(heldObjectsOf(tag), tag, named, namedOf);
  const carrying = (...blobs: readonly Uint8Array[]) =>
    entryOf(note, { attachments: blobs.map((blob) => new LinkValue(linkOf(blob))) });

  it("holds the rows of a blob of its schema that is not recorded, however deep in a recorded object's closure", async () => {
    const deep = entryOf(tag, { names: ["deep"] });
    const near = entryOf(tag, { names: ["near"], of: new LinkValue(deep.link) });
    const recordedTagNames = indexOverObjects(recordedStatements, tag, named, namedOf);
    const queryable = newQueryable();
    await recordIn(queryable, [carrying(near.bytes)], [deep.bytes, near.bytes, ...schemas]);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).toEqual(["deep", "near"]);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), recordedTagNames)).toEqual([]);
  });

  it("holds the rows of a root of its schema, and of no blob of another schema", async () => {
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
    await queryable.store.commit(
      batchOf([entryOf(tag, { names: ["tag"] }), entryOf(note, { names: ["note"] })], schemas),
    );
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).toEqual(["tag"]);
  });

  it("holds no rows of a blob of the batch that the write did not keep", async () => {
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
    await queryable.store.commit(
      batchOf([entryOf(note, {})], [entryOf(tag, { names: ["outside the closure"] }).bytes, ...schemas]),
    );
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).toEqual([]);
  });

  it.each([
    ["bytes that are not CBOR", new Uint8Array([0xff, 0xfe])],
    ["text", new TextEncoder().encode("an image")],
    ["CBOR that is not an object", Uint8Array.of(0x82, 1, 2)],
    ["a map under no tag of an object", Uint8Array.of(0xa1, 0x61, 0x61, 1)],
  ])("holds no rows of %s, which it does not fail on", async (_, blob) => {
    const other = entryOf(tag, { names: ["other"] });
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
    await queryable.store.commit(batchOf([carrying(blob, other.bytes)], [blob, other.bytes, ...schemas]));
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).toEqual(["other"]);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).toEqual([]);
  });

  it("gives no row of a blob that names its schema and does not fit it, which is no failure", async () => {
    const strict = encodeSchema<Entry>({
      title: "Named",
      fields: { name: string(), names: array(string()), attachments: array(link()) },
    });
    const misfit = objectFormat.encode(new ObjectValue(strict.link, { names: ["misfit"] }));
    const fitting = entryOf(strict, { name: "a", names: ["fitting"] });
    const index = indexOverObjects(heldObjectsOf(strict), strict, named, namedOf);
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
    await queryable.store.commit(
      batchOf([carrying(misfit, fitting.bytes)], [misfit, fitting.bytes, strict.bytes, ...schemas]),
    );
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual(["fitting"]);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual([]);
  });

  describe("whose rows throw on a blob", () => {
    const [unreadable, readable] = [entryOf(tag, { names: ["unreadable"] }), entryOf(tag, { names: ["a"] })];
    const readableNamedOf = (object: { readonly data: Entry }) => {
      const rows = namedOf(object);
      if (rows[0]?.name === "unreadable") throw new Error("does not read");
      return rows;
    };

    async function queryableHoldingBoth() {
      const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
      await queryable.store.commit(batchOf([unreadable, readable], schemas));
      return queryable;
    }

    it("fails on the blob its rows throw on, and still gives the rows of the other blobs", async () => {
      const index = indexOverObjects(heldObjectsOf(tag), tag, named, readableNamedOf);
      const queryable = await queryableHoldingBoth();
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual(["a"]);
      expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual([
        { input: unreadable.link, error: "does not read" },
      ]);
    });

    it("keeps no row that its rows gave of the blob before they threw", async () => {
      const index = indexOverObjects(heldObjectsOf(tag), tag, named, function* (object) {
        yield* namedOf(object);
        readableNamedOf(object);
      });
      const queryable = await queryableHoldingBoth();
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual(["a"]);
    });
  });

  it("fails on a blob when the data of a row of it does not fit the schema of the index", async () => {
    const misfit = entryOf(tag, { n: 1 });
    const index = indexOverObjects(heldObjectsOf(tag), tag, named, (object) => [
      ...namedOf(object),
      ...(object.data.n === undefined ? [] : [{ name: object.data.n as unknown as string }]),
    ]);
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
    await queryable.store.commit(batchOf([entryOf(tag, { names: ["a"] }), misfit], schemas));
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual(["a"]);
    expect(
      (await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), index)).map(({ input }) => input),
    ).toEqual([misfit.link]);
  });

  describe("on a store that fails", () => {
    const attachment = new TextEncoder().encode("an attachment");
    const other = entryOf(tag, { names: ["other"] });
    const nested = entryOf(tag, { names: ["nested"] });
    const reaching = entryOf(tag, { names: ["reaching"], of: new LinkValue(nested.link) });
    const carrier = carrying(attachment, other.bytes, reaching.bytes);

    async function queryableGiving(failingLink: Link<unknown>, give: () => Promise<Uint8Array | undefined>) {
      const failing = { isOn: true };
      const queryable = new CollectionQueryable(
        new Store(
          backendGetting((link, readStoredBytes) =>
            failing.isOn && link === failingLink ? give() : readStoredBytes(),
          ),
        ),
        functionsMade(),
      );
      await queryable.store.commit(
        batchOf([carrier], [attachment, other.bytes, nested.bytes, reaching.bytes, ...schemas]),
      );
      return { queryable, failing };
    }

    it.each([
      ["an object of its schema", other.link],
      ["a blob of no schema", linkOf(attachment)],
      ["an object of another schema", carrier.link],
    ])("is not filled when the store throws for %s, and a later reading reads the blob", async (_, link) => {
      const diskError = new Error("the disk is gone");
      const { queryable, failing } = await queryableGiving(link, () => Promise.reject(diskError));
      await expect(rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).rejects.toBe(diskError);
      failing.isOn = false;
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).toEqual([
        "nested",
        "other",
        "reaching",
      ]);
    });

    it("is not filled over a collection object when the store throws for a member, and the members are still counted", async () => {
      const diskError = new Error("the disk is gone");
      const { queryable, failing } = await queryableGiving(other.link, () => Promise.reject(diskError));
      const collection = collectionOf([other.link, reaching.link]);
      await queryable.store.commit(batchOf([collection], collection.schema.blobs));
      const members = await queryable.sourceOfCollection(collection.link);
      expect(await members.memberCountOf(heldBlobs)).toBe(2);
      await expect(rowDataOf(members, tagNames)).rejects.toBe(diskError);
      failing.isOn = false;
      expect(await namesOf(members, tagNames)).toEqual(["other", "reaching"]);
    });

    it("is not filled when the store does not hold a blob that it lists", async () => {
      const { queryable } = await queryableGiving(other.link, async () => undefined);
      await expect(rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).rejects.toThrow(
        `${other.link} is read of a store that gives no blob for ${other.link} of its closure`,
      );
    });

    it("is not filled when the store holds another blob under a link", async () => {
      const { queryable } = await queryableGiving(other.link, async () => nested.bytes);
      await expect(rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).rejects.toThrow(
        `another blob under ${other.link}`,
      );
    });
  });

  describe("read of a later snapshot", () => {
    const [firstTag, secondTag] = [entryOf(tag, { names: ["x"] }), entryOf(tag, { names: ["y"] })];
    const [first, second] = [
      entryOf(note, { names: ["a"], of: new LinkValue(firstTag.link) }),
      entryOf(note, { names: ["b"], of: new LinkValue(secondTag.link) }),
    ];

    it("reads the blobs put since the last reading with their closures, and no other blob", async () => {
      const requestedLinks: Link<unknown>[] = [];
      const queryable = new CollectionQueryable(new Store(backendNoting(requestedLinks)), functionsMade());
      await queryable.store.commit(batchOf([first], [firstTag.bytes, ...schemas]));
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).toEqual(["x"]);
      await queryable.store.commit(batchOf([second], [secondTag.bytes]));
      requestedLinks.length = 0;
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).toEqual(["x", "y"]);
      const requestedBlobs = [...requestedLinks];
      const closureOfSecond = await queryable.store.closure(second.link);
      expect(requestedBlobs).toEqual(expect.arrayContaining([second.link, secondTag.link]));
      expect(requestedBlobs.filter((link) => !closureOfSecond.has(link))).toEqual([]);
    });

    it("goes on from the last reading that went through, after one that fails", async () => {
      const requestedLinks: Link<unknown>[] = [];
      const diskError = new Error("the disk is gone");
      let isGone = false;
      const queryable = new CollectionQueryable(
        new Store(
          backendGetting((link, readStoredBytes) => {
            if (isGone) return Promise.reject(diskError);
            requestedLinks.push(link);
            return readStoredBytes();
          }),
        ),
        functionsMade(),
      );
      await queryable.store.commit(batchOf([first], [firstTag.bytes, ...schemas]));
      await rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames);
      await queryable.store.commit(batchOf([second], [secondTag.bytes]));
      isGone = true;
      await expect(rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).rejects.toBe(diskError);
      isGone = false;
      requestedLinks.length = 0;
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).toEqual(["x", "y"]);
      expect(requestedLinks).not.toContain(firstTag.link);
    });

    it("takes in the blobs that another store on the same backend writes", async () => {
      const backend = new BlobsBackend(memoryDatabase());
      const [queryable, other] = [new CollectionQueryable(new Store(backend), functionsMade()), new Store(backend)];
      await queryable.store.commit(batchOf([first], [firstTag.bytes, ...schemas]));
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).toEqual(["x"]);
      await other.commit(batchOf([second], [secondTag.bytes]));
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), tagNames)).toEqual(["x", "y"]);
    });

    it("goes on with records and with blobs each from where it left off, in a union with an index of records", async () => {
      const requestedLinks: Link<unknown>[] = [];
      const queryable = newQueryable(backendNoting(requestedLinks));
      const union = noteNames.union(tagNames);
      await recordIn(queryable, [first], [firstTag.bytes, ...schemas]);
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), union)).toEqual(["a", "x"]);
      await recordIn(queryable, [second], [secondTag.bytes]);
      requestedLinks.length = 0;
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), union)).toEqual(["a", "b", "x", "y"]);
      expect(requestedLinks).toContain(second.link);
      expect(requestedLinks).toContain(secondTag.link);
      expect(requestedLinks).not.toContain(first.link);
      expect(requestedLinks).not.toContain(firstTag.link);
    });
  });
});

describe("an index over every blob held", () => {
  const blobSizeSchema = schema("Sized", { blob: link(), size: integer() });
  const blobSizes = heldBlobs.rowsOfFunction(
    functionGiving(blobSizeSchema, ({ link, bytes }) => [{ blob: new LinkValue(link), size: bytes.length }]),
  );
  const sizesIn = async (queryable: CollectionQueryable) =>
    (await rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), blobSizes))
      .map(({ blob, size }) => [blob.link, size])
      .sort();
  // why: a blob that two schemas share is held once.
  const sizesOf = (...blobs: readonly Uint8Array[]) =>
    [...new Map(blobs.map((blob) => [linkOf(blob), blob.length]))].sort();
  const text = new TextEncoder().encode("an image");
  const first = entryOf(tag, { names: ["a"] });
  const second = entryOf(note, { attachments: [new LinkValue(linkOf(text))] });

  it("holds the rows of each blob by its link and bytes, an object of any schema and what is not an object", async () => {
    const queryable = newQueryable();
    await queryable.store.commit(batchOf([first, second], [text, ...schemas]));
    expect(await sizesIn(queryable)).toEqual(sizesOf(first.bytes, second.bytes, text, ...schemas));
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), blobSizes)).toEqual([]);
  });

  it("reads only the blobs put since the last reading", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const queryable = new CollectionQueryable(new Store(backendNoting(requestedLinks)), functionsMade());
    await queryable.store.commit(batchOf([first], tag.blobs));
    expect(await sizesIn(queryable)).toEqual(sizesOf(first.bytes, ...tag.blobs));
    await queryable.store.commit(batchOf([second], [text, ...note.blobs]));
    requestedLinks.length = 0;
    expect(await sizesIn(queryable)).toEqual(sizesOf(first.bytes, second.bytes, text, ...schemas));
    expect(requestedLinks).not.toContain(first.link);
    expect(requestedLinks).toContain(linkOf(text));
  });
});

describe("the rows of an index read of the source at a snapshot", () => {
  const tagNames: NameIndex = indexOverObjects(heldObjectsOf(tag), tag, named, namedOf);
  const [firstTag, secondTag] = [entryOf(tag, { names: ["x"] }), entryOf(tag, { names: ["y"] })];
  const [first, second] = [
    entryOf(note, { names: ["a"], of: new LinkValue(firstTag.link) }),
    entryOf(note, { names: ["b"], of: new LinkValue(secondTag.link) }),
  ];

  it("are the same of the source at a later snapshot, which counts an attachment written since", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [first], [firstTag.bytes, ...schemas]);
    const heldCount = (await heldLinksIn(queryable)).length;
    expect(queryable.sourceAt(await queryable.store.snapshot()).blobCount).toBe(heldCount);
    const attachment = new TextEncoder().encode("an attachment");
    await queryable.store.commit({ roots: [linkOf(attachment)], blobs: [attachment] });
    const later = queryable.sourceAt(await queryable.store.snapshot());
    expect(later.blobCount).toBe(heldCount + 1);
    expect(await namesOf(later, noteNames)).toEqual(["a"]);
  });

  it("are those of the blobs they count, though more are written while an index of records and of blobs is read", async () => {
    let writeAfterCounting: (() => Promise<void>) | undefined;
    const backend = new (class extends BlobsBackend {
      override async blobCount() {
        const blobCount = await super.blobCount();
        const write = writeAfterCounting;
        writeAfterCounting = undefined;
        await write?.();
        return blobCount;
      }
    })(memoryDatabase());
    const queryable = newQueryable(backend);
    const union = noteNames.union(tagNames);
    await recordIn(queryable, [first], [firstTag.bytes, ...schemas]);
    const heldCount = (await heldLinksIn(queryable)).length;
    writeAfterCounting = () => recordIn(queryable, [second], [secondTag.bytes]);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    expect(await namesOf(snapshot, union)).toEqual(["a", "x"]);
    expect(snapshot.blobCount).toBe(heldCount);
    const later = queryable.sourceAt(await queryable.store.snapshot());
    expect(await namesOf(later, union)).toEqual(["a", "b", "x", "y"]);
    expect(later.blobCount).toBe((await heldLinksIn(queryable)).length);
  });
});

describe("an index over another index", () => {
  const upperNames: NameIndex = indexOverRows(noteNames, named, ({ data }) => [{ name: data.name.toUpperCase() }]);
  const [first, second] = [entryOf(note, { names: ["a"] }), entryOf(note, { names: ["b"] })];

  it("holds the rows that its rows give of each row of the other index", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [entryOf(note, { names: ["b", "a"] })], schemas);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), upperNames)).toEqual(["A", "B"]);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), noteNames)).toEqual(["a", "b"]);
  });

  it("holds no rows of an object of the schema of those rows that the store holds", async () => {
    const [listed, unlisted] = [encodeObject(named, { name: "listed" }), encodeObject(named, { name: "unlisted" })];
    const queryable = newQueryable();
    await recordIn(
      queryable,
      [first, listed, entryOf(note, { of: new LinkValue(unlisted.link) })],
      [unlisted.bytes, named.bytes, ...schemas],
    );
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), upperNames)).toEqual(["A"]);
  });

  it("leaves its rows and those it reads out of the store, and out of an index over the blobs of their schema", async () => {
    const namedBlobs = indexOverObjects(heldObjectsOf(named), named, named, ({ data }) => [data]);
    const queryable = newQueryable();
    await recordIn(queryable, [first], [named.bytes, ...schemas]);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    for (const each of [noteNames, upperNames])
      for (const { link } of await snapshot.rowsOf(each)) expect(await queryable.store.get(link)).toBeUndefined();
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), namedBlobs)).toEqual([]);
  });

  it("reads through the indexes it is over: their rows by link, and what those link to from the store", async () => {
    const traced = schema("Traced", { name: string(), from: link() });
    const tracedNotes = indexOverObjects(recordedStatements, note, traced, ({ link, data }) =>
      data.names.map((name) => ({ name, from: new LinkValue(link) })),
    );
    const tracedRows = indexOverRows(tracedNotes, traced, ({ link, data }) => [
      { name: data.name.toUpperCase(), from: new LinkValue(link) },
    ]);
    const sources = indexOverRows(tracedRows, named, async function* ({ data }, reader) {
      const row = await readObject(reader, data.from.link, traced);
      const record = await readObject(reader, row.data.from.link, note);
      yield { name: `${data.name} from ${row.data.name} of ${record.data.n}` };
    });
    const queryable = newQueryable();
    await recordIn(queryable, [entryOf(note, { names: ["a", "b"], n: 1 })], schemas);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), sources)).toEqual([
      "A from a of 1",
      "B from b of 1",
    ]);
  });

  it("reads the closure of a row through the indexes it is over, with the schemas of their rows, which the store does not hold", async () => {
    const traced = schema("Traced", { name: string(), from: link() });
    const retraced = schema("Retraced", { name: string(), from: link() });
    const tracedNotes = indexOverObjects(recordedStatements, note, traced, ({ link, data }) =>
      data.names.map((name) => ({ name, from: new LinkValue(link) })),
    );
    const retracedRows = indexOverRows(tracedNotes, retraced, ({ link, data }) => [
      { name: data.name.toUpperCase(), from: new LinkValue(link) },
    ]);
    const closure = new Set<Link<unknown>>();
    const closures = indexOverRows(retracedRows, named, async function* ({ link, data }, reader) {
      const pending: Link<unknown>[] = [link];
      for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
        if (closure.has(next)) continue;
        closure.add(next);
        const bytes = await reader.get(next);
        if (bytes !== undefined) pending.push(...objectFormat.links(objectFormat.decode(bytes)));
      }
      yield { name: data.name };
    });
    const tracedRow = encodeObject(traced, { name: "a", from: new LinkValue(first.link) });
    const retracedRow = encodeObject(retraced, { name: "A", from: new LinkValue(tracedRow.link) });
    const queryable = newQueryable();
    await recordIn(queryable, [first], schemas);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), closures)).toEqual(["A"]);
    expect(closure).toEqual(
      new Set([retracedRow.link, retraced.link, tracedRow.link, traced.link, first.link, note.link, rootSchema.link]),
    );
    for (const { link } of [retraced, traced]) expect(await queryable.store.get(link)).toBeUndefined();
  });

  it("holds its rows with those of an index of records, in a union", async () => {
    const union = upperNames.union(indexOverObjects(recordedStatements, tag, named, namedOf));
    const queryable = newQueryable();
    await recordIn(queryable, [first, entryOf(tag, { names: ["t"] })], schemas);
    expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), union)).toEqual(["A", "t"]);
  });

  describe("read of a later snapshot", () => {
    const upperNamesNoting = (readNames: string[], names: NameIndex = noteNames): NameIndex =>
      indexOverRows(names, named, ({ data }) => {
        readNames.push(data.name);
        return [{ name: data.name.toUpperCase() }];
      });

    it("reads only the rows that the other index gave since the last reading", async () => {
      const readNames: string[] = [];
      const index = upperNamesNoting(readNames);
      const queryable = newQueryable();
      await recordIn(queryable, [first], schemas);
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual(["A"]);
      await recordIn(queryable, [second]);
      expect(await namesOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual(["A", "B"]);
      expect(readNames).toEqual(["a", "b"]);
    });

    it("reads each recorded object once for the other index and each index over it", async () => {
      const requestedLinks: Link<unknown>[] = [];
      const otherUpperNames = upperNamesNoting([]);
      const queryable = newQueryable(backendNoting(requestedLinks));
      await recordIn(queryable, [first], schemas);
      await recordedStatementsIn(queryable);
      requestedLinks.length = 0;
      await rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), upperNames);
      await rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), noteNames);
      await rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), otherUpperNames);
      expect(requestedLinks.filter((link) => link === first.link)).toHaveLength(1);
    });
  });
});

describe("an index over the blobs that the rows of another index link to", () => {
  const cardSchema = schema("Card Link", { card: link(), by: string() });
  const noteCards = indexOverObjects(recordedStatements, note, cardSchema, ({ data }) =>
    data.card === undefined ? [] : [{ card: data.card, by: data.names[0] ?? "" }],
  );
  const blobSizeSchema = schema("Sized", { blob: link(), size: integer() });
  const blobSizes = functionGiving(blobSizeSchema, ({ link, bytes }) => [
    { blob: new LinkValue(link), size: bytes.length },
  ]);
  const sizesOver = (index: typeof noteCards) => index.linksAt("card").rowsOfFunction(blobSizes);
  const cardSizes = sizesOver(noteCards);
  const sizesIn = async (queryable: CollectionQueryable, index = cardSizes) =>
    (await rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), index))
      .map(({ blob, size }) => [blob.link, size])
      .sort();
  const sizesOf = (...blobs: readonly Uint8Array[]) => blobs.map((blob) => [linkOf(blob), blob.length]).sort();
  const image = new TextEncoder().encode("an image");
  const card = entryOf(tag, { name: "Alice" });
  const noteOf = (target: Link<unknown>, by: string) => entryOf(note, { card: new LinkValue(target), names: [by] });

  it("holds the rows of each blob linked to, an object of any schema and what is not an object", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [noteOf(card.link, "a"), noteOf(linkOf(image), "b")], [card.bytes, image, ...schemas]);
    expect(await sizesIn(queryable)).toEqual(sizesOf(card.bytes, image));
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), cardSizes)).toEqual([]);
  });

  it("holds no rows of a blob that the store holds and no row links to", async () => {
    const queryable = newQueryable();
    const unrecorded = noteOf(linkOf(image), "sent");
    await queryable.store.commit(batchOf([unrecorded, card], [image, ...schemas]));
    await recordIn(queryable, [entryOf(note, { about: new LinkValue(card.link) })]);
    expect(await sizesIn(queryable)).toEqual([]);
  });

  it("reads a blob once, however many rows link to it", async () => {
    const readLinks: Link<unknown>[] = [];
    const index = noteCards.linksAt("card").rowsOfFunction(
      functionGiving(blobSizeSchema, ({ link, bytes }) => {
        readLinks.push(link);
        return [{ blob: new LinkValue(link), size: bytes.length }];
      }),
    );
    const queryable = newQueryable();
    await recordIn(queryable, [noteOf(card.link, "a"), noteOf(card.link, "b")], [card.bytes, ...schemas]);
    expect(await sizesIn(queryable, index)).toEqual(sizesOf(card.bytes));
    expect(readLinks).toEqual([card.link]);
  });

  it("reads of a later snapshot only the blobs that rows have linked to since", async () => {
    const readLinks: Link<unknown>[] = [];
    const index = noteCards.linksAt("card").rowsOfFunction(
      functionGiving(blobSizeSchema, ({ link, bytes }) => {
        readLinks.push(link);
        return [{ blob: new LinkValue(link), size: bytes.length }];
      }),
    );
    const queryable = newQueryable();
    await recordIn(queryable, [noteOf(card.link, "a")], [card.bytes, ...schemas]);
    expect(await sizesIn(queryable, index)).toEqual(sizesOf(card.bytes));
    await recordIn(queryable, [noteOf(linkOf(image), "b"), noteOf(card.link, "c")], [image]);
    readLinks.length = 0;
    expect(await sizesIn(queryable, index)).toEqual(sizesOf(card.bytes, image));
    expect(readLinks).toEqual([linkOf(image)]);
  });

  it("is given no blob of a later snapshot where nothing was put since", async () => {
    const readLinks: Link<unknown>[] = [];
    const index = noteCards.linksAt("card").rowsOfFunction(
      functionGiving(blobSizeSchema, ({ link, bytes }) => {
        readLinks.push(link);
        return [{ blob: new LinkValue(link), size: bytes.length }];
      }),
    );
    const queryable = newQueryable();
    await recordIn(queryable, [noteOf(card.link, "a")], [card.bytes, ...schemas]);
    expect(await sizesIn(queryable, index)).toEqual(sizesOf(card.bytes));
    readLinks.length = 0;
    expect(await sizesIn(queryable, index)).toEqual(sizesOf(card.bytes));
    expect(readLinks).toEqual([]);
  });

  it("has as the input of a failure the blob that its rows throw on, and not the row that links to it", async () => {
    const index = noteCards.linksAt("card").rowsOfFunction(
      functionGiving(blobSizeSchema, ({ link, bytes }) => {
        if (link === card.link) throw new Error("does not read");
        return [{ blob: new LinkValue(link), size: bytes.length }];
      }),
    );
    const queryable = newQueryable();
    await recordIn(queryable, [noteOf(card.link, "a"), noteOf(linkOf(image), "b")], [card.bytes, image, ...schemas]);
    expect(await sizesIn(queryable, index)).toEqual(sizesOf(image));
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual([
      { input: card.link, error: "does not read" },
    ]);
  });

  it("has among its results no failure of the index that gives the rows", async () => {
    const readableCards = indexOverObjects(recordedStatements, note, cardSchema, ({ data }) => {
      if (data.card === undefined) throw new Error("does not read");
      return [{ card: data.card, by: "" }];
    });
    const unreadable = entryOf(note, { names: ["unreadable"] });
    const queryable = newQueryable();
    await recordIn(queryable, [unreadable, noteOf(card.link, "a")], [card.bytes, ...schemas]);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), sizesOver(readableCards))).toEqual(
      [],
    );
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), readableCards)).toEqual([
      { input: unreadable.link, error: "does not read" },
    ]);
  });

  it("reads a row of an index that the rows link to, which the store does not hold", async () => {
    const tracedSchema = schema("Traced Name", { name: string(), row: link() });
    const tracedNames = indexOverRows(noteNames, tracedSchema, ({ link, data }) => [
      { name: data.name, row: new LinkValue(link) },
    ]);
    const index = tracedNames.linksAt("row").rowsOfFunction(blobSizes);
    const queryable = newQueryable();
    await recordIn(queryable, [entryOf(note, { names: ["a"] })], schemas);
    const row = encodeObject(named, { name: "a" });
    expect(await sizesIn(queryable, index)).toEqual(sizesOf(row.bytes));
    expect(await queryable.store.get(row.link)).toBeUndefined();
  });

  describe("where a row links to a blob outside the closure of what it is read of", () => {
    const read = entryOf(note, { names: ["a"] });
    const failure = {
      input: read.link,
      error: `a row of ${read.link} links to ${linkOf(image)}, which is not in its closure`,
    };

    it("has a failure of what was read and no row of it, whether or not the store holds the blob", async () => {
      const imageCards = indexOverObjects(recordedStatements, note, cardSchema, () => [
        { card: new LinkValue(linkOf(image)), by: "" },
      ]);
      const queryable = newQueryable();
      await recordIn(queryable, [read], schemas);
      expect(await rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), imageCards)).toEqual([]);
      expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), imageCards)).toEqual([failure]);
      const holdingQueryable = newQueryable();
      await holdingQueryable.store.commit({ roots: [linkOf(image)], blobs: [image] });
      await recordIn(holdingQueryable, [read], schemas);
      expect(await rowDataOf(holdingQueryable.sourceAt(await holdingQueryable.store.snapshot()), imageCards)).toEqual(
        [],
      );
      expect(await failuresOf(holdingQueryable.sourceAt(await holdingQueryable.store.snapshot()), imageCards)).toEqual([
        failure,
      ]);
      expect(await sizesIn(holdingQueryable, sizesOver(imageCards))).toEqual([]);
    });

    it("has none of the rows of what was read, where another of them links to a blob in the closure", async () => {
      const cards = indexOverObjects(recordedStatements, note, cardSchema, ({ link }) => [
        { card: new LinkValue(link), by: "" },
        { card: new LinkValue(linkOf(image)), by: "" },
      ]);
      const queryable = newQueryable();
      await recordIn(queryable, [read], schemas);
      expect(await rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), cards)).toEqual([]);
      expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), cards)).toEqual([failure]);
    });

    it("has a failure of what was read where the blob is the schema of the rows", async () => {
      const schemaCards = indexOverObjects(recordedStatements, note, cardSchema, () => [
        { card: new LinkValue(cardSchema.link), by: "" },
      ]);
      const queryable = newQueryable();
      await recordIn(queryable, [read], schemas);
      expect(await rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), schemaCards)).toEqual([]);
      expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), schemaCards)).toEqual([
        { input: read.link, error: `a row of ${read.link} links to ${cardSchema.link}, which is not in its closure` },
      ]);
    });
  });

  it("is refused where a row may hold no link under the field", () => {
    const optionalCards = indexOverObjects(recordedStatements, note, note, ({ data }) => [data]);
    // @ts-expect-error: a row holds text under `by`.
    expect(() => noteCards.linksAt("by")).toThrow("a row of Card Link may hold no link under by");
    // @ts-expect-error: a row may leave `card` out.
    expect(() => optionalCards.linksAt("card")).toThrow("a row of Note may hold no link under card");
    const cardLinks = indexOverObjects(recordedStatements, note, schema("Card Only", { card: link() }), () => []);
    // why: the compiler takes a name typed as a string where every field of the rows is a link.
    const misspelled: string = "crad";
    expect(() => cardLinks.linksAt(misspelled)).toThrow("a row of Card Only may hold no link under crad");
  });
});
