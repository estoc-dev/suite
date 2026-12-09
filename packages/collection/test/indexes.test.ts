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
  CollectionQueryable,
  collectionOf,
  heldBlobs,
  heldObjectsOf,
  type Index,
  type OrderedRowData,
  recordedStatements,
  rowsInOrderOf,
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

async function rowDataOf<F>(objects: AsyncIterable<{ readonly data: F }>): Promise<F[]> {
  const rows: F[] = [];
  for await (const { data } of objects) rows.push(data);
  return rows;
}

const dataInOrder = async <F extends ValueMap>(orderedRows: UniformCollection<OrderedRowData<F>>) =>
  (await rowsInOrderOf(orderedRows)).map(({ data }) => data);

const namesOf = async (rows: UniformCollection<Named>) =>
  (await dataInOrder(rows.orderedBy("name"))).map(({ name }) => name);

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
    expect(await namesOf(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "a",
      "b",
    ]);
  });

  it("holds a row once, however many objects give it", async () => {
    const queryable = newQueryable();
    await recordIn(
      queryable,
      [entryOf(note, { names: ["a"], n: 1 }), entryOf(note, { names: ["a", "a"], n: 2 })],
      schemas,
    );
    expect(await namesOf(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["a"]);
  });

  describe("with its rows ordered by some of their fields", () => {
    const entry = schema("Entry", { name: string(), n: optional(integer()), of: optional(link()) });
    type EntryData = DataOf<typeof entry>;

    async function rowsOf(entries: readonly EntryData[], linkedObjects: readonly KeptObject[] = []) {
      const rows = indexOverObjects(recordedStatements, note, entry, () => entries);
      const queryable = newQueryable();
      const attachments = linkedObjects.map(({ link }) => new LinkValue(link));
      await recordIn(queryable, [entryOf(note, { attachments })], batchOf(linkedObjects, schemas).blobs);
      return rows.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    }

    it("gives a row that leaves a field out before those that hold any value, and numbers in their order", async () => {
      const entries = [{ name: "b", n: 2 }, { name: "a", n: 10 }, { name: "a", n: 9 }, { name: "a" }, { name: "ab" }];
      const rows = (await rowsOf(entries)).orderedBy("name", "n");
      expect(await dataInOrder(rows)).toEqual([
        { name: "a" },
        { name: "a", n: 9 },
        { name: "a", n: 10 },
        { name: "ab" },
        { name: "b", n: 2 },
      ]);
    });

    it("orders links by their bytes, and rows that hold the same link by their other fields, whatever their own links", async () => {
      const linkedObjects = ["x", "y", "z"].map((name) => entryOf(note, { name }));
      const links = linkedObjects.map(({ link }) => link).sort();
      const names = ["d", "c", "b", "a"];
      const entries = links.flatMap((link) => names.map((name) => ({ name, of: new LinkValue(link) })));
      const rows = (await rowsOf(entries, linkedObjects)).orderedBy("of");
      const expectedRows = links.flatMap((link) => names.toSorted().map((name) => ({ name, of: new LinkValue(link) })));
      const inOrder = await rowsInOrderOf(rows);
      expect(inOrder.map(({ data }) => data)).toEqual(expectedRows);
      // why: were the rows of one link in the order of their own links, an order by those would pass as well.
      const inOrderOfLinks = links.flatMap((link) =>
        inOrder
          .filter(({ data }) => data.of?.link === link)
          .map((row) => row.link)
          .toSorted(),
      );
      expect(inOrder.map((row) => row.link)).not.toEqual(inOrderOfLinks);
    });

    it.each(["constructor", "__proto__"])(
      "puts a row that leaves out a field named %s before those that hold one",
      async (field) => {
        const labeled = schema("Labeled", { id: string(), [field]: optional(string()) });
        const entries = [{ id: "with", [field]: "a" }, { id: "without" }];
        const labeledRows = indexOverObjects(recordedStatements, note, labeled, () => entries);
        const queryable = newQueryable();
        await recordIn(queryable, [entryOf(note, {})], schemas);
        const rows = labeledRows.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy(field);
        expect((await dataInOrder(rows)).map(({ id }) => id)).toEqual(["without", "with"]);
      },
    );

    it("orders strings by their code points", async () => {
      const entries = [{ name: "\u{1F600}" }, { name: "\uFF5E" }, { name: "a" }];
      const rows = (await rowsOf(entries)).orderedBy("name");
      expect((await dataInOrder(rows)).map(({ name }) => name)).toEqual(["a", "\uFF5E", "\u{1F600}"]);
    });

    it("gives the rows whose indexes are within a range, and fewer where it holds no more", async () => {
      const rows = (await rowsOf(["c", "a", "e", "b", "d"].map((name) => ({ name })))).orderedBy("name");
      const namesWithin = async (start: number, end: number) =>
        (await dataInOrder(rows.rowsWithin("index", start, end))).map(({ name }) => name);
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
      const rows = wideRows.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy(...names);
      const byLink = entries.map((each) => encodeObject(wide, each)).sort((a, b) => (a.link < b.link ? -1 : 1));
      expect(byLink.map(({ data }) => data.field63)).not.toEqual([1, 2, 3, 4]);
      expect((await dataInOrder(rows)).map(({ field63 }) => field63)).toEqual([1, 2, 3, 4]);
      expect((await dataInOrder(rows.rowsWithin("index", 0, 1))).map(({ field63 }) => field63)).toEqual([1]);
    });

    it.each([
      [0.5, 1],
      [0, Number.NaN],
      [0, 2 ** 53],
      [-(2 ** 53), 1],
    ])(
      "is not declared within a range from %s to %s, which are not both integers that an object holds",
      async (start, end) => {
        const rows = (await rowsOf([{ name: "a" }])).orderedBy("name");
        expect(() => rows.rowsWithin("index", start, end)).toThrow("a range is from one integer to another");
      },
    );

    it("is by fields of its rows, and by each of them in the order of their names where none is asked for", async () => {
      const rows = await rowsOf(["d", "c", "b", "a"].map((name) => ({ name })));
      const inOrder = await rowsInOrderOf(rows.orderedBy());
      expect(inOrder.map(({ data }) => data.name)).toEqual(["a", "b", "c", "d"]);
      // why: were the links of these rows in that order, an order by links alone would pass as well.
      const links = inOrder.map(({ link }) => link);
      expect(links).not.toEqual(links.toSorted());
      // @ts-expect-error: the rows have no field of that name.
      expect(() => rows.orderedBy("title")).toThrow("a row of Entry has no field title");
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
    expect(await namesOf(givenNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "inside",
    ]);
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
    expect(await namesOf(cardNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "Alice",
      "Bob",
    ]);
  });

  it("holds the rows of each index that it is a union of, each row once", async () => {
    const noteOrTagNames = noteNames.union(indexOverObjects(recordedStatements, tag, named, namedOf));
    const queryable = newQueryable();
    await recordIn(queryable, [entryOf(note, { names: ["a", "b"] }), entryOf(tag, { names: ["b", "c"] })], schemas);
    expect(await namesOf(noteOrTagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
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
    await expect(rowDataOf(aboutNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).rejects.toBe(
      readError,
    );
    expect(givenObjects).toEqual([]);
    delete readOverride.get;
    expect(await namesOf(aboutNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["a"]);
    expect(givenObjects).toEqual([record.link]);
  });

  it("is not filled when the store does not hold the blob, before its rows are given the object", async () => {
    const givenObjects: Link<unknown>[] = [];
    const aboutNames = aboutNamesNoting(givenObjects);
    const { queryable } = await queryableFailingToRead(async () => undefined);
    await expect(
      rowDataOf(aboutNames.boundTo(queryable.collectionOf(await queryable.store.snapshot()))),
    ).rejects.toThrow(`${record.link} is read of a store that gives no blob for ${about.link} of its closure`);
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
    expect(await namesOf(readableNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "a",
    ]);
    expect(await failuresOf(readableNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      { input: unreadable.link, error: "does not read" },
    ]);
  });

  it("has the text of what was thrown as the error, where that is not an Error", async () => {
    const index = indexOverObjects(recordedStatements, note, named, () => {
      throw 7;
    });
    const queryable = await queryableRecording(readable);
    expect(await failuresOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      { input: readable.link, error: "7" },
    ]);
  });

  it("fails on a recorded object when the data of a row does not fit its schema", async () => {
    const index = indexOverObjects(recordedStatements, note, named, (object) =>
      object.data.names[0] === "unreadable" ? [{ name: 1 as unknown as string }] : namedOf(object),
    );
    const queryable = await queryableRecording(unreadable, readable);
    expect(await namesOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["a"]);
    expect(await failuresOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      { input: unreadable.link, error: expect.stringContaining("#/name: not a string") },
    ]);
  });

  it("keeps no row that its rows gave of something before they threw on it", async () => {
    const index = indexOverObjects(recordedStatements, note, named, function* (object) {
      yield* namedOf(object);
      readableNamedOf(object);
    });
    const queryable = await queryableRecording(unreadable, readable);
    expect(await namesOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["a"]);
    expect(await failuresOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      { input: unreadable.link, error: "does not read" },
    ]);
  });

  it("does not read again what it failed on, and reads what is listed after it", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const queryable = newQueryable(backendNoting(requestedLinks));
    await recordIn(queryable, [readable], schemas);
    expect(await failuresOf(readableNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(
      [],
    );
    await recordIn(queryable, [unreadable]);
    expect(
      await failuresOf(readableNames.boundTo(queryable.collectionOf(await queryable.store.snapshot()))),
    ).toHaveLength(1);
    requestedLinks.length = 0;
    await recordIn(queryable, [entryOf(note, { names: ["b"] })]);
    expect(await namesOf(readableNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "a",
      "b",
    ]);
    expect(requestedLinks).not.toContain(unreadable.link);
    expect(
      await failuresOf(readableNames.boundTo(queryable.collectionOf(await queryable.store.snapshot()))),
    ).toHaveLength(1);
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
    await expect(rowDataOf(aboutNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).rejects.toBe(
      diskError,
    );
    isGone = false;
    expect(await namesOf(aboutNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["a"]);
    expect(await failuresOf(aboutNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
  });

  describe("read by another index", () => {
    it("has its failure among its own results, and not among those of that index, which is read as it is", async () => {
      const upperNames = upperNamesOf(readableNames);
      const queryable = await queryableRecording(unreadable, readable);
      expect(await namesOf(upperNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
        "A",
      ]);
      expect(await failuresOf(upperNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(
        [],
      );
      expect(await failuresOf(readableNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(
        [{ input: unreadable.link, error: "does not read" }],
      );
    });

    it("gives that index, as a failure of its own, the row that its rows throw on", async () => {
      const index = indexOverRows(noteNames, named, ({ data }) => {
        if (data.name === "unreadable") throw readError;
        return [data];
      });
      const queryable = await queryableRecording(unreadable, readable);
      expect(await namesOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["a"]);
      expect(await failuresOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
        { input: encodeObject(named, { name: "unreadable" }).link, error: "does not read" },
      ]);
      expect(await namesOf(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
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
    expect(await namesOf(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["a"]);
    await recordIn(queryable, [second]);
    requestedLinks.length = 0;
    expect(await namesOf(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "a",
      "b",
    ]);
    expect(requestedLinks).toContain(second.link);
    expect(requestedLinks).not.toContain(first.link);
  });

  it("holds the rows of all the recorded objects for another index", async () => {
    const tagNames = indexOverObjects(recordedStatements, tag, named, namedOf);
    const queryable = newQueryable();
    await recordIn(queryable, [first, entryOf(tag, { names: ["t"] })], schemas);
    expect(await namesOf(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["a"]);
    expect(await namesOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["t"]);
  });

  it("takes in the objects that are recorded through another store on the same backend", async () => {
    const backend = new BlobsBackend(memoryDatabase());
    const [queryable, other] = [newQueryable(backend), new Store(backend)];
    await recordIn(queryable, [first], schemas);
    expect(await namesOf(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["a"]);
    await other.commit({ statements: [second.link], blobs: batchOf([second]).blobs });
    expect(await namesOf(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "a",
      "b",
    ]);
  });

  it("gives the same rows to readings that overlap", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [first, second], schemas);
    const snapshots = (await Promise.all([queryable.store.snapshot(), queryable.store.snapshot()])).map((snapshot) =>
      queryable.collectionOf(snapshot),
    );
    expect(await Promise.all(snapshots.map((snapshot) => namesOf(noteNames.boundTo(snapshot))))).toEqual([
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
    await rowDataOf(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    await recordIn(queryable, [second]);
    isGone = true;
    await expect(rowDataOf(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).rejects.toBe(
      diskError,
    );
    isGone = false;
    requestedLinks.length = 0;
    expect(await namesOf(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "a",
      "b",
    ]);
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
  const sortedNamesOf = async (rows: UniformCollection<DataOf<typeof counted>>) =>
    (await dataInOrder(rows.orderedBy("name"))).map(({ name }) => name);
  const sortedCountsOf = async (rows: UniformCollection<DataOf<typeof counted>>) =>
    (await dataInOrder(rows.orderedBy("n"))).map(({ n }) => n);

  it("are each given once when gone through", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [first, second, third], schemas);
    const names = (await rowDataOf(countedNotes.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).map(
      ({ name }) => name,
    );
    expect(names.sort()).toEqual(["a", "b", "c"]);
  });

  it("are counted, all of them and those of them that hold a value", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [first, second, third], schemas);
    const rows = countedNotes.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    expect(await rows.memberCount()).toBe(3);
    expect(await rows.rowsWhere("n", 2).memberCount()).toBe(1);
    expect(await rows.rowsWhere("n", 4).memberCount()).toBe(0);
  });

  it("are the same in each order", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [first, second, third], schemas);
    const rows = countedNotes.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    expect(await dataInOrder(rows.orderedBy("name"))).toEqual([
      { name: "a", n: 3 },
      { name: "b", n: 2 },
      { name: "c", n: 1 },
    ]);
    expect(await dataInOrder(rows.orderedBy("n"))).toEqual([
      { name: "c", n: 1 },
      { name: "b", n: 2 },
      { name: "a", n: 3 },
    ]);
  });

  it("are put in each order with the rows given since an earlier reading", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [first], schemas);
    expect(await sortedNamesOf(countedNotes.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(
      ["a"],
    );
    await recordIn(queryable, [second]);
    expect(
      await sortedCountsOf(countedNotes.boundTo(queryable.collectionOf(await queryable.store.snapshot()))),
    ).toEqual([1, 3]);
    await recordIn(queryable, [third]);
    const rows = countedNotes.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    expect(await sortedNamesOf(rows)).toEqual(["a", "b", "c"]);
    expect(await sortedCountsOf(rows)).toEqual([1, 2, 3]);
  });

  it("keep to their snapshot, in an order asked for after a later one gave more", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [first], schemas);
    const rows = countedNotes.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    await recordIn(queryable, [second]);
    expect(await sortedNamesOf(countedNotes.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(
      ["a", "c"],
    );
    expect(await sortedNamesOf(rows)).toEqual(["a"]);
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
    expect(await namesOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "deep",
      "near",
    ]);
    expect(await namesOf(recordedTagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(
      [],
    );
  });

  it("holds the rows of a root of its schema, and of no blob of another schema", async () => {
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
    await queryable.store.commit(
      batchOf([entryOf(tag, { names: ["tag"] }), entryOf(note, { names: ["note"] })], schemas),
    );
    expect(await namesOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["tag"]);
  });

  it("holds no rows of a blob of the batch that the write did not keep", async () => {
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
    await queryable.store.commit(
      batchOf([entryOf(note, {})], [entryOf(tag, { names: ["outside the closure"] }).bytes, ...schemas]),
    );
    expect(await namesOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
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
    expect(await namesOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "other",
    ]);
    expect(await failuresOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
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
    expect(await namesOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["fitting"]);
    expect(await failuresOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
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
      expect(await namesOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["a"]);
      expect(await failuresOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
        { input: unreadable.link, error: "does not read" },
      ]);
    });

    it("keeps no row that its rows gave of the blob before they threw", async () => {
      const index = indexOverObjects(heldObjectsOf(tag), tag, named, function* (object) {
        yield* namedOf(object);
        readableNamedOf(object);
      });
      const queryable = await queryableHoldingBoth();
      expect(await namesOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["a"]);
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
    expect(await namesOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["a"]);
    expect(
      (await failuresOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).map(
        ({ input }) => input,
      ),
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
      await expect(rowDataOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).rejects.toBe(
        diskError,
      );
      failing.isOn = false;
      expect(await namesOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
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
      const members = await queryable.heldCollection(collection.link);
      expect(await members.memberCount()).toBe(2);
      await expect(rowDataOf(tagNames.boundTo(members))).rejects.toBe(diskError);
      failing.isOn = false;
      expect(await namesOf(tagNames.boundTo(members))).toEqual(["other", "reaching"]);
    });

    it("is not filled when the store does not hold a blob that it lists", async () => {
      const { queryable } = await queryableGiving(other.link, async () => undefined);
      await expect(
        rowDataOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot()))),
      ).rejects.toThrow(`${other.link} is read of a store that gives no blob for ${other.link} of its closure`);
    });

    it("is not filled when the store holds another blob under a link", async () => {
      const { queryable } = await queryableGiving(other.link, async () => nested.bytes);
      await expect(
        rowDataOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot()))),
      ).rejects.toThrow(`another blob under ${other.link}`);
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
      expect(await namesOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["x"]);
      await queryable.store.commit(batchOf([second], [secondTag.bytes]));
      requestedLinks.length = 0;
      expect(await namesOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
        "x",
        "y",
      ]);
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
      await rowDataOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
      await queryable.store.commit(batchOf([second], [secondTag.bytes]));
      isGone = true;
      await expect(rowDataOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).rejects.toBe(
        diskError,
      );
      isGone = false;
      requestedLinks.length = 0;
      expect(await namesOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
        "x",
        "y",
      ]);
      expect(requestedLinks).not.toContain(firstTag.link);
    });

    it("takes in the blobs that another store on the same backend writes", async () => {
      const backend = new BlobsBackend(memoryDatabase());
      const [queryable, other] = [new CollectionQueryable(new Store(backend), functionsMade()), new Store(backend)];
      await queryable.store.commit(batchOf([first], [firstTag.bytes, ...schemas]));
      expect(await namesOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["x"]);
      await other.commit(batchOf([second], [secondTag.bytes]));
      expect(await namesOf(tagNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
        "x",
        "y",
      ]);
    });

    it("goes on with records and with blobs each from where it left off, in a union with an index of records", async () => {
      const requestedLinks: Link<unknown>[] = [];
      const queryable = newQueryable(backendNoting(requestedLinks));
      const union = noteNames.union(tagNames);
      await recordIn(queryable, [first], [firstTag.bytes, ...schemas]);
      expect(await namesOf(union.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
        "a",
        "x",
      ]);
      await recordIn(queryable, [second], [secondTag.bytes]);
      requestedLinks.length = 0;
      expect(await namesOf(union.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
        "a",
        "b",
        "x",
        "y",
      ]);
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
    (await rowDataOf(blobSizes.boundTo(queryable.collectionOf(await queryable.store.snapshot()))))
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
    expect(await failuresOf(blobSizes.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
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

describe("the rows of an index bound to a snapshot", () => {
  const tagNames: NameIndex = indexOverObjects(heldObjectsOf(tag), tag, named, namedOf);
  const [firstTag, secondTag] = [entryOf(tag, { names: ["x"] }), entryOf(tag, { names: ["y"] })];
  const [first, second] = [
    entryOf(note, { names: ["a"], of: new LinkValue(firstTag.link) }),
    entryOf(note, { names: ["b"], of: new LinkValue(secondTag.link) }),
  ];

  it("say how many blobs the store held when the snapshot was taken", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [first], [firstTag.bytes, ...schemas]);
    const heldCount = (await heldLinksIn(queryable)).length;
    expect(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())).blobCount).toBe(heldCount);
    const attachment = new TextEncoder().encode("an attachment");
    await queryable.store.commit({ roots: [linkOf(attachment)], blobs: [attachment] });
    const rows = noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    expect(await namesOf(rows)).toEqual(["a"]);
    expect(rows.blobCount).toBe(heldCount + 1);
    expect(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())).blobCount).toBe(heldCount + 1);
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
    const rows = union.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    expect(await namesOf(rows)).toEqual(["a", "x"]);
    expect(rows.blobCount).toBe(heldCount);
    const laterRows = union.boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    expect(await namesOf(laterRows)).toEqual(["a", "b", "x", "y"]);
    expect(laterRows.blobCount).toBe((await heldLinksIn(queryable)).length);
  });
});

describe("an index over another index", () => {
  const upperNames: NameIndex = indexOverRows(noteNames, named, ({ data }) => [{ name: data.name.toUpperCase() }]);
  const [first, second] = [entryOf(note, { names: ["a"] }), entryOf(note, { names: ["b"] })];

  it("holds the rows that its rows give of each row of the other index", async () => {
    const queryable = newQueryable();
    await recordIn(queryable, [entryOf(note, { names: ["b", "a"] })], schemas);
    expect(await namesOf(upperNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "A",
      "B",
    ]);
    expect(await namesOf(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "a",
      "b",
    ]);
  });

  it("holds no rows of an object of the schema of those rows that the store holds", async () => {
    const [listed, unlisted] = [encodeObject(named, { name: "listed" }), encodeObject(named, { name: "unlisted" })];
    const queryable = newQueryable();
    await recordIn(
      queryable,
      [first, listed, entryOf(note, { of: new LinkValue(unlisted.link) })],
      [unlisted.bytes, named.bytes, ...schemas],
    );
    expect(await namesOf(upperNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["A"]);
  });

  it("leaves its rows and those it reads out of the store, and out of an index over the blobs of their schema", async () => {
    const namedBlobs = indexOverObjects(heldObjectsOf(named), named, named, ({ data }) => [data]);
    const queryable = newQueryable();
    await recordIn(queryable, [first], [named.bytes, ...schemas]);
    const rows = [
      noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())),
      upperNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())),
    ];
    for (const each of rows) for await (const { link } of each) expect(await queryable.store.get(link)).toBeUndefined();
    expect(await namesOf(namedBlobs.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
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
    expect(await namesOf(sources.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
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
    expect(await namesOf(closures.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["A"]);
    expect(closure).toEqual(
      new Set([retracedRow.link, retraced.link, tracedRow.link, traced.link, first.link, note.link, rootSchema.link]),
    );
    for (const { link } of [retraced, traced]) expect(await queryable.store.get(link)).toBeUndefined();
  });

  it("holds its rows with those of an index of records, in a union", async () => {
    const union = upperNames.union(indexOverObjects(recordedStatements, tag, named, namedOf));
    const queryable = newQueryable();
    await recordIn(queryable, [first, entryOf(tag, { names: ["t"] })], schemas);
    expect(await namesOf(union.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["A", "t"]);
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
      expect(await namesOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["A"]);
      await recordIn(queryable, [second]);
      expect(await namesOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
        "A",
        "B",
      ]);
      expect(readNames).toEqual(["a", "b"]);
    });

    it("reads each recorded object once for the other index and each index over it", async () => {
      const requestedLinks: Link<unknown>[] = [];
      const otherUpperNames = upperNamesNoting([]);
      const queryable = newQueryable(backendNoting(requestedLinks));
      await recordIn(queryable, [first], schemas);
      await recordedStatementsIn(queryable);
      requestedLinks.length = 0;
      await rowDataOf(upperNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
      await rowDataOf(noteNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
      await rowDataOf(otherUpperNames.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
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
    (await rowDataOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot()))))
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
    expect(await failuresOf(cardSizes.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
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
    expect(await failuresOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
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
    expect(
      await failuresOf(sizesOver(readableCards).boundTo(queryable.collectionOf(await queryable.store.snapshot()))),
    ).toEqual([]);
    expect(await failuresOf(readableCards.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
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
      expect(await rowDataOf(imageCards.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
      expect(await failuresOf(imageCards.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
        failure,
      ]);
      const holdingQueryable = newQueryable();
      await holdingQueryable.store.commit({ roots: [linkOf(image)], blobs: [image] });
      await recordIn(holdingQueryable, [read], schemas);
      expect(
        await rowDataOf(imageCards.boundTo(holdingQueryable.collectionOf(await holdingQueryable.store.snapshot()))),
      ).toEqual([]);
      expect(
        await failuresOf(imageCards.boundTo(holdingQueryable.collectionOf(await holdingQueryable.store.snapshot()))),
      ).toEqual([failure]);
      expect(await sizesIn(holdingQueryable, sizesOver(imageCards))).toEqual([]);
    });

    it("has none of the rows of what was read, where another of them links to a blob in the closure", async () => {
      const cards = indexOverObjects(recordedStatements, note, cardSchema, ({ link }) => [
        { card: new LinkValue(link), by: "" },
        { card: new LinkValue(linkOf(image)), by: "" },
      ]);
      const queryable = newQueryable();
      await recordIn(queryable, [read], schemas);
      expect(await rowDataOf(cards.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
      expect(await failuresOf(cards.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
        failure,
      ]);
    });

    it("has a failure of what was read where the blob is the schema of the rows", async () => {
      const schemaCards = indexOverObjects(recordedStatements, note, cardSchema, () => [
        { card: new LinkValue(cardSchema.link), by: "" },
      ]);
      const queryable = newQueryable();
      await recordIn(queryable, [read], schemas);
      expect(await rowDataOf(schemaCards.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(
        [],
      );
      expect(await failuresOf(schemaCards.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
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
