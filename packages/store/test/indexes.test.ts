import {
  blobsOf,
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
} from "@estoc/object";
import { array, type DataOf, integer, link, optional, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  type Batch,
  collectionOf,
  heldBlobs,
  heldObjectsOf,
  type Index,
  indexOver,
  recordedStatements,
  SqliteBackend,
  Store,
  type UniformCollection,
} from "../src/index.ts";
import { failuresOf, indexOverObjects, indexOverRows } from "./objects.ts";

// Every field these tests write, each optional, so that a note or a tag holds any of them.
const fields = {
  names: optional(array(string())),
  name: optional(string()),
  n: optional(integer()),
  number: optional(string()),
  of: optional(link()),
  attachments: optional(array(link())),
  card: optional(link()),
  about: optional(link()),
  shared: optional(link()),
};
const note = schema("Note", fields);
const tag = schema("Tag", fields);
type Entry = DataOf<typeof note>;
const schemas = [note, tag].flatMap(({ blobs }) => blobs);
const named = schema("Named", { name: string() });
type Named = DataOf<typeof named>;
type NameIndex = Index<Named>;
const namedOf = ({ data }: { readonly data: Entry }): Named[] => (data.names ?? []).map((name) => ({ name }));

const noteNames: NameIndex = indexOverObjects(recordedStatements, note, named, namedOf);

const pair = schema("Pair", { key: string(), value: string() });

async function rowDataOf<F>(objects: AsyncIterable<{ readonly data: F }>): Promise<F[]> {
  const rows: F[] = [];
  for await (const { data } of objects) rows.push(data);
  return rows;
}

const namesOf = async (rows: UniformCollection<Named>) =>
  (await rowDataOf(rows.orderedBy("name"))).map(({ name }) => name);

const backendGetting = (
  get: (link: Link<unknown>, readStoredBytes: () => Promise<Uint8Array | undefined>) => Promise<Uint8Array | undefined>,
): SqliteBackend =>
  new (class extends SqliteBackend {
    override get(link: Link<unknown>) {
      return get(link, () => super.get(link));
    }
  })();

const backendNoting = (requestedLinks: Link<unknown>[]): SqliteBackend =>
  backendGetting((link, readStoredBytes) => {
    requestedLinks.push(link);
    return readStoredBytes();
  });

const newStore = (backend = new SqliteBackend()) => new Store(backend);

interface KeptObject {
  readonly link: Link<EncodedObject>;
  readonly bytes: Uint8Array;
}

const batchOf = (objects: readonly KeptObject[], blobs: Iterable<Uint8Array> = []): Batch => ({
  roots: objects.map(({ link }) => link),
  blobs: [...objects.map(({ bytes }) => bytes), ...blobs],
});

/** Lists the records first, so that a count taken after it is of what an index reads. */
async function listRecordsOf(store: Store): Promise<void> {
  for await (const _ of store.records());
}

async function recordIn(store: Store, objects: readonly KeptObject[], blobs?: Iterable<Uint8Array>): Promise<void> {
  await store.record({ statements: objects.map(({ link }) => link), blobs: batchOf(objects, blobs).blobs });
}

describe("an index over records", () => {
  it("holds the rows of the objects that its records link to, of the schemas it reads", async () => {
    const store = newStore();
    const unlistedNote = encodeObject(note, { names: ["unlisted"] });
    await recordIn(
      store,
      [
        encodeObject(note, { names: ["b", "a"] }),
        encodeObject(tag, { names: ["tag"], of: new LinkValue(unlistedNote.link) }),
      ],
      [unlistedNote.bytes, ...schemas],
    );
    expect(await namesOf(noteNames.boundTo(await store.snapshot()))).toEqual(["a", "b"]);
  });

  it("holds a row once, however many objects give it", async () => {
    const store = newStore();
    await recordIn(
      store,
      [encodeObject(note, { names: ["a"], n: 1 }), encodeObject(note, { names: ["a", "a"], n: 2 })],
      schemas,
    );
    expect(await namesOf(noteNames.boundTo(await store.snapshot()))).toEqual(["a"]);
  });

  describe("with its rows ordered by some of their fields", () => {
    const entry = schema("Entry", { name: string(), n: optional(integer()), of: optional(link()) });
    type EntryData = DataOf<typeof entry>;

    async function rowsOf(entries: readonly EntryData[], linkedObjects: readonly KeptObject[] = []) {
      const store = newStore();
      const attachments = linkedObjects.map(({ link }) => new LinkValue(link));
      await recordIn(store, [encodeObject(note, { attachments })], batchOf(linkedObjects, schemas).blobs);
      return indexOverObjects(recordedStatements, note, entry, () => entries).boundTo(await store.snapshot());
    }

    it("gives a row that leaves a field out before those that hold any value, and numbers in their order", async () => {
      const entries = [{ name: "b", n: 2 }, { name: "a", n: 10 }, { name: "a", n: 9 }, { name: "a" }, { name: "ab" }];
      const rows = (await rowsOf(entries)).orderedBy("name", "n");
      expect(await rowDataOf(rows)).toEqual([
        { name: "a" },
        { name: "a", n: 9 },
        { name: "a", n: 10 },
        { name: "ab" },
        { name: "b", n: 2 },
      ]);
    });

    it("orders links by their bytes, and rows that hold the same in its fields by their own links", async () => {
      const linkedObjects = ["x", "y", "z"].map((name) => encodeObject(note, { name }));
      const links = linkedObjects.map(({ link }) => link).sort();
      const entries = links.flatMap((link) => ["b", "a"].map((name) => ({ name, of: new LinkValue(link) })));
      const rows = (await rowsOf(entries, linkedObjects)).orderedBy("of");
      const expectedRows = links.flatMap((of) =>
        entries
          .filter((each) => each.of.link === of)
          .map((each) => encodeObject(entry, each))
          .sort((a, b) => (a.link < b.link ? -1 : 1))
          .map(({ data }) => data),
      );
      expect(await rowDataOf(rows)).toEqual(expectedRows);
    });

    it.each(["constructor", "__proto__"])(
      "puts a row that leaves out a field named %s before those that hold one",
      async (field) => {
        const labeled = schema("Labeled", { id: string(), [field]: optional(string()) });
        const store = newStore();
        await recordIn(store, [encodeObject(note, {})], schemas);
        const entries = [{ id: "with", [field]: "a" }, { id: "without" }];
        const rows = indexOverObjects(recordedStatements, note, labeled, () => entries)
          .boundTo(await store.snapshot())
          .orderedBy(field);
        expect((await rowDataOf(rows)).map(({ id }) => id)).toEqual(["without", "with"]);
      },
    );

    it("orders strings by their code points", async () => {
      const entries = [{ name: "\u{1F600}" }, { name: "\uFF5E" }, { name: "a" }];
      const rows = (await rowsOf(entries)).orderedBy("name");
      expect((await rowDataOf(rows)).map(({ name }) => name)).toEqual(["a", "\uFF5E", "\u{1F600}"]);
    });

    it("gives so many of its rows after the first so many, and fewer where it holds no more", async () => {
      const rows = (await rowsOf(["c", "a", "e", "b", "d"].map((name) => ({ name })))).orderedBy("name");
      const namesFrom = async (start: number, count: number) =>
        (await rows.rowsFrom(start, count)).map(({ data }) => data.name);
      expect(await namesFrom(1, 2)).toEqual(["b", "c"]);
      expect(await namesFrom(3, 5)).toEqual(["d", "e"]);
      expect(await namesFrom(5, 1)).toEqual([]);
      expect(await namesFrom(0, 0)).toEqual([]);
      expect(await namesFrom(2, Number.MAX_SAFE_INTEGER)).toEqual(["c", "d", "e"]);
      expect(await namesFrom(Number.MAX_SAFE_INTEGER, 1)).toEqual([]);
    });

    it("is by sixty-four fields, the last of which alone tells its rows apart", async () => {
      const names = Array.from({ length: 64 }, (_, at) => `field${at}`);
      const wide = schema("Wide", Object.fromEntries(names.map((name) => [name, integer()])));
      const entries = [3, 1, 4, 2].map((last) =>
        Object.fromEntries(names.map((name, at) => [name, at === 63 ? last : 0])),
      );
      const store = newStore();
      await recordIn(store, [encodeObject(note, {})], schemas);
      const rows = indexOverObjects(recordedStatements, note, wide, () => entries)
        .boundTo(await store.snapshot())
        .orderedBy(...names);
      const byLink = entries.map((each) => encodeObject(wide, each)).sort((a, b) => (a.link < b.link ? -1 : 1));
      expect(byLink.map(({ data }) => data.field63)).not.toEqual([1, 2, 3, 4]);
      expect((await rowDataOf(rows)).map(({ field63 }) => field63)).toEqual([1, 2, 3, 4]);
      expect((await rows.rowsFrom(0, 1)).map(({ data }) => data.field63)).toEqual([1]);
    });

    it.each([
      [-1, 1],
      [0, -1],
      [0.5, 1],
      [0, Number.NaN],
      [0, 2 ** 53],
      [2 ** 53, 1],
    ])("is refused from %s for %s, which are not both counts of rows", async (start, count) => {
      const rows = (await rowsOf([{ name: "a" }])).orderedBy("name");
      await expect(rows.rowsFrom(start, count)).rejects.toThrow("is no count of rows");
    });

    it("is by fields of its rows, and by none where the order is that of their links", async () => {
      const entries = [{ name: "b" }, { name: "a" }];
      const links = entries.map((each) => encodeObject(entry, each).link).sort();
      const linksOf = async (rows: AsyncIterable<{ readonly link: Link<unknown> }>) => {
        const given: Link<unknown>[] = [];
        for await (const { link } of rows) given.push(link);
        return given;
      };
      const rows = await rowsOf(entries);
      expect(await linksOf(rows.orderedBy())).toEqual(links);
      // @ts-expect-error: the rows have no field of that name
      rows.orderedBy("title");
    });
  });

  it("gives its rows the blobs of an object's closure, and no other blob that the store holds", async () => {
    const [inside, outside] = [encodeObject(tag, { name: "inside" }), encodeObject(tag, { name: "outside" })];
    const givenNames = indexOverObjects(recordedStatements, note, named, async function* (_, reader) {
      for (const { link, data } of [inside, outside])
        if ((await reader.get(link)) !== undefined && data.name !== undefined) yield { name: data.name };
    });
    const store = newStore();
    await recordIn(store, [encodeObject(note, { card: new LinkValue(inside.link) })], [inside.bytes, ...schemas]);
    await store.write(batchOf([outside]));
    expect(await namesOf(givenNames.boundTo(await store.snapshot()))).toEqual(["inside"]);
  });

  it("gives rows that depend on an object's closure", async () => {
    const cardNames = indexOverObjects(recordedStatements, note, named, async function* ({ data }, reader) {
      if (data.card === undefined) return;
      const { name } = (await readObject(reader, data.card.link, tag)).data;
      if (name !== undefined) yield { name };
    });
    const cards = ["Bob", "Alice"].map((name) => encodeObject(tag, { name }));
    const store = newStore();
    await recordIn(
      store,
      cards.map(({ link }) => encodeObject(note, { card: new LinkValue(link) })),
      [...cards.map(({ bytes }) => bytes), ...schemas],
    );
    expect(await namesOf(cardNames.boundTo(await store.snapshot()))).toEqual(["Alice", "Bob"]);
  });

  it("holds the rows of each index that it is a union of, each row once", async () => {
    const store = newStore();
    await recordIn(
      store,
      [encodeObject(note, { names: ["a", "b"] }), encodeObject(tag, { names: ["b", "c"] })],
      schemas,
    );
    const noteOrTagNames = noteNames.union(indexOverObjects(recordedStatements, tag, named, namedOf));
    expect(await namesOf(noteOrTagNames.boundTo(await store.snapshot()))).toEqual(["a", "b", "c"]);
  });

  it("reads a blob from the store once for a recorded object, the object among them, however many indexes read it", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const store = newStore(backendNoting(requestedLinks));
    const card = encodeObject(tag, { name: "Alice" });
    const record = encodeObject(note, { card: new LinkValue(card.link) });
    await recordIn(store, [record], [card.bytes, ...schemas]);
    await listRecordsOf(store);
    requestedLinks.length = 0;
    const cardNameAs = (key: string) =>
      indexOverObjects(recordedStatements, note, pair, async function* ({ data }, reader) {
        if (data.card === undefined) return;
        const { name } = (await readObject(reader, data.card.link, tag)).data;
        if (name !== undefined) yield { key, value: name };
      });
    const rows = cardNameAs("a")
      .union(cardNameAs("b"), cardNameAs("b"))
      .boundTo(await store.snapshot());
    expect(await rowDataOf(rows.orderedBy("key", "value"))).toEqual([
      { key: "a", value: "Alice" },
      { key: "b", value: "Alice" },
    ]);
    expect(requestedLinks.filter((link) => link === card.link)).toHaveLength(1);
    expect(requestedLinks.filter((link) => link === record.link)).toHaveLength(1);
  });

  it.each([
    ["a schema it reads", note],
    ["a schema it does not read", tag],
  ])(
    "is not filled when the backend holds another blob under the link of a recorded object, of %s",
    async (_, schema) => {
      const [listedObject, other] = [encodeObject(note, { names: ["a"] }), encodeObject(schema, { names: ["b"] })];
      const swappedBackend = new (class extends SqliteBackend {
        override get(link: Link<unknown>) {
          return super.get(link === listedObject.link ? other.link : link);
        }
      })();
      await recordIn(newStore(swappedBackend), [listedObject, other], schemas);
      await expect(rowDataOf(noteNames.boundTo(await newStore(swappedBackend).snapshot()))).rejects.toThrow(
        `another blob under ${listedObject.link}`,
      );
    },
  );
});

describe("an index whose rows read a blob of a recorded object's closure", () => {
  const about = encodeObject(note, { names: ["a"] });
  const record = encodeObject(note, { about: new LinkValue(about.link) });
  const aboutNamesNoting = (givenObjects: Link<unknown>[]) =>
    indexOverObjects(recordedStatements, note, named, async function* ({ link, data }, reader) {
      givenObjects.push(link);
      if (data.about !== undefined) yield* namedOf(await readObject(reader, data.about.link, note));
    });

  /** The Records are read before `about` fails, so the failure comes where the closure of `record` is read. */
  async function storeFailingToRead(readAbout: () => Promise<Uint8Array | undefined>) {
    const readOverride: { get?: () => Promise<Uint8Array | undefined> } = {};
    const backend = new (class extends SqliteBackend {
      override get(link: Link<unknown>): Promise<Uint8Array | undefined> {
        return link === about.link && readOverride.get !== undefined ? readOverride.get() : super.get(link);
      }
    })();
    const store = newStore(backend);
    await recordIn(store, [record], [about.bytes, ...schemas]);
    await store.recordedStatements();
    readOverride.get = readAbout;
    return { store, readOverride };
  }

  it("is not filled when the store throws for the blob, before its rows are given the object, and a later reading reads the object", async () => {
    const readError = new Error("the disk is gone");
    const { store, readOverride } = await storeFailingToRead(() => Promise.reject(readError));
    const givenObjects: Link<unknown>[] = [];
    const aboutNames = aboutNamesNoting(givenObjects);
    await expect(rowDataOf(aboutNames.boundTo(await store.snapshot()))).rejects.toBe(readError);
    expect(givenObjects).toEqual([]);
    delete readOverride.get;
    expect(await namesOf(aboutNames.boundTo(await store.snapshot()))).toEqual(["a"]);
    expect(givenObjects).toEqual([record.link]);
  });

  it("is not filled when the store does not hold the blob, before its rows are given the object", async () => {
    const { store } = await storeFailingToRead(async () => undefined);
    const givenObjects: Link<unknown>[] = [];
    await expect(rowDataOf(aboutNamesNoting(givenObjects).boundTo(await store.snapshot()))).rejects.toThrow(
      `${record.link} is read of a store that gives no blob for ${about.link} of its closure`,
    );
    expect(givenObjects).toEqual([]);
  });
});

describe("an index that fails on something it reads", () => {
  const [unreadable, readable] = [encodeObject(note, { names: ["unreadable"] }), encodeObject(note, { names: ["a"] })];
  const readError = new Error("does not read");
  const readableNamedOf = (object: { readonly data: Entry }) => {
    const rows = namedOf(object);
    if (rows[0]?.name === "unreadable") throw readError;
    return rows;
  };
  const readableNames: NameIndex = indexOverObjects(recordedStatements, note, named, readableNamedOf);
  const upperNamesOf = (index: NameIndex): NameIndex =>
    indexOverRows(index, named, ({ data }) => [{ name: data.name.toUpperCase() }]);

  async function storeRecording(...objects: readonly KeptObject[]) {
    const store = newStore();
    await recordIn(store, objects, schemas);
    return store;
  }

  it("gives the rows of what else it reads, and has a failure of what it threw on with the message", async () => {
    const store = await storeRecording(unreadable, readable);
    expect(await namesOf(readableNames.boundTo(await store.snapshot()))).toEqual(["a"]);
    expect(await failuresOf(readableNames.boundTo(await store.snapshot()))).toEqual([
      { input: unreadable.link, error: "does not read" },
    ]);
  });

  it("has the text of what was thrown as the error, where that is not an Error", async () => {
    const index = indexOverObjects(recordedStatements, note, named, () => {
      throw 7;
    });
    const store = await storeRecording(readable);
    expect(await failuresOf(index.boundTo(await store.snapshot()))).toEqual([{ input: readable.link, error: "7" }]);
  });

  it("fails on a recorded object when the data of a row does not fit its schema", async () => {
    const index = indexOverObjects(recordedStatements, note, named, (object) =>
      object.data.names?.[0] === "unreadable" ? [{ name: 1 as unknown as string }] : namedOf(object),
    );
    const store = await storeRecording(unreadable, readable);
    expect(await namesOf(index.boundTo(await store.snapshot()))).toEqual(["a"]);
    expect(await failuresOf(index.boundTo(await store.snapshot()))).toEqual([
      { input: unreadable.link, error: expect.stringContaining("#/name: not a string") },
    ]);
  });

  it("keeps no row that its rows gave of something before they threw on it", async () => {
    const index = indexOverObjects(recordedStatements, note, named, function* (object) {
      yield* namedOf(object);
      readableNamedOf(object);
    });
    const store = await storeRecording(unreadable, readable);
    expect(await namesOf(index.boundTo(await store.snapshot()))).toEqual(["a"]);
    expect(await failuresOf(index.boundTo(await store.snapshot()))).toEqual([
      { input: unreadable.link, error: "does not read" },
    ]);
  });

  it("does not read again what it failed on, and reads what is listed after it", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const store = newStore(backendNoting(requestedLinks));
    await recordIn(store, [readable], schemas);
    expect(await failuresOf(readableNames.boundTo(await store.snapshot()))).toEqual([]);
    await recordIn(store, [unreadable]);
    expect(await failuresOf(readableNames.boundTo(await store.snapshot()))).toHaveLength(1);
    requestedLinks.length = 0;
    await recordIn(store, [encodeObject(note, { names: ["b"] })]);
    expect(await namesOf(readableNames.boundTo(await store.snapshot()))).toEqual(["a", "b"]);
    expect(requestedLinks).not.toContain(unreadable.link);
    expect(await failuresOf(readableNames.boundTo(await store.snapshot()))).toHaveLength(1);
  });

  it("has no failure where the store failed to give what its rows read, and a later reading reads that again", async () => {
    const about = encodeObject(note, { names: ["a"] });
    const record = encodeObject(note, { about: new LinkValue(about.link) });
    const aboutNames = indexOverObjects(recordedStatements, note, named, async function* ({ data }, reader) {
      if (data.about !== undefined) yield* namedOf(await readObject(reader, data.about.link, note));
    });
    const diskError = new Error("the disk is gone");
    let isGone = false;
    const store = newStore(
      backendGetting((link, readStoredBytes) =>
        isGone && link === about.link ? Promise.reject(diskError) : readStoredBytes(),
      ),
    );
    await recordIn(store, [record], [about.bytes, ...schemas]);
    isGone = true;
    await expect(rowDataOf(aboutNames.boundTo(await store.snapshot()))).rejects.toBe(diskError);
    isGone = false;
    expect(await namesOf(aboutNames.boundTo(await store.snapshot()))).toEqual(["a"]);
    expect(await failuresOf(aboutNames.boundTo(await store.snapshot()))).toEqual([]);
  });

  describe("read by another index", () => {
    it("has its failure among its own results, and not among those of that index, which is read as it is", async () => {
      const store = await storeRecording(unreadable, readable);
      const upperNames = upperNamesOf(readableNames);
      expect(await namesOf(upperNames.boundTo(await store.snapshot()))).toEqual(["A"]);
      expect(await failuresOf(upperNames.boundTo(await store.snapshot()))).toEqual([]);
      expect(await failuresOf(readableNames.boundTo(await store.snapshot()))).toEqual([
        { input: unreadable.link, error: "does not read" },
      ]);
    });

    it("gives that index, as a failure of its own, the row that its rows throw on", async () => {
      const store = await storeRecording(unreadable, readable);
      const index = indexOverRows(noteNames, named, ({ data }) => {
        if (data.name === "unreadable") throw readError;
        return [data];
      });
      expect(await namesOf(index.boundTo(await store.snapshot()))).toEqual(["a"]);
      expect(await failuresOf(index.boundTo(await store.snapshot()))).toEqual([
        { input: encodeObject(named, { name: "unreadable" }).link, error: "does not read" },
      ]);
      expect(await namesOf(noteNames.boundTo(await store.snapshot()))).toEqual(["a", "unreadable"]);
    });
  });
});

describe("an index over records, read of a later snapshot", () => {
  const [first, second] = [encodeObject(note, { names: ["a"] }), encodeObject(note, { names: ["b"] })];

  it("reads only the objects recorded since the last reading", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const store = newStore(backendNoting(requestedLinks));
    await recordIn(store, [first], schemas);
    expect(await namesOf(noteNames.boundTo(await store.snapshot()))).toEqual(["a"]);
    await recordIn(store, [second]);
    requestedLinks.length = 0;
    expect(await namesOf(noteNames.boundTo(await store.snapshot()))).toEqual(["a", "b"]);
    expect(requestedLinks).toContain(second.link);
    expect(requestedLinks).not.toContain(first.link);
  });

  it("holds the rows of all the recorded objects for another index", async () => {
    const store = newStore();
    await recordIn(store, [first, encodeObject(tag, { names: ["t"] })], schemas);
    expect(await namesOf(noteNames.boundTo(await store.snapshot()))).toEqual(["a"]);
    expect(
      await namesOf(indexOverObjects(recordedStatements, tag, named, namedOf).boundTo(await store.snapshot())),
    ).toEqual(["t"]);
  });

  it("takes in the objects that are recorded through another store on the same backend", async () => {
    const backend = new SqliteBackend();
    const [store, others] = [newStore(backend), newStore(backend)];
    await recordIn(store, [first], schemas);
    expect(await namesOf(noteNames.boundTo(await store.snapshot()))).toEqual(["a"]);
    await recordIn(others, [second]);
    expect(await namesOf(noteNames.boundTo(await store.snapshot()))).toEqual(["a", "b"]);
  });

  it("reads each recorded object once for readings that overlap", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const store = newStore(backendNoting(requestedLinks));
    await recordIn(store, [first], schemas);
    await listRecordsOf(store);
    requestedLinks.length = 0;
    const snapshots = await Promise.all([store.snapshot(), store.snapshot()]);
    expect(await Promise.all(snapshots.map((snapshot) => namesOf(noteNames.boundTo(snapshot))))).toEqual([
      ["a"],
      ["a"],
    ]);
    expect(requestedLinks.filter((link) => link === first.link)).toHaveLength(1);
  });

  it("goes on from the last reading that went through, after one that fails", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const diskError = new Error("the disk is gone");
    let isGone = false;
    const store = newStore(
      backendGetting((link, readStoredBytes) => {
        if (isGone) return Promise.reject(diskError);
        requestedLinks.push(link);
        return readStoredBytes();
      }),
    );
    await recordIn(store, [first], schemas);
    await rowDataOf(noteNames.boundTo(await store.snapshot()));
    await recordIn(store, [second]);
    isGone = true;
    await expect(rowDataOf(noteNames.boundTo(await store.snapshot()))).rejects.toBe(diskError);
    isGone = false;
    requestedLinks.length = 0;
    expect(await namesOf(noteNames.boundTo(await store.snapshot()))).toEqual(["a", "b"]);
    expect(requestedLinks).not.toContain(first.link);
  });
});

describe("the rows of an index", () => {
  const counted = schema("Counted", { name: string(), n: integer() });
  const countedOf = ({ data: { name, n } }: { readonly data: Entry }) =>
    name === undefined || n === undefined ? [] : [{ name, n }];
  const countedNotes = indexOverObjects(recordedStatements, note, counted, countedOf);
  const [first, second, third] = [
    encodeObject(note, { name: "a", n: 3 }),
    encodeObject(note, { name: "c", n: 1 }),
    encodeObject(note, { name: "b", n: 2 }),
  ];
  const sortedNamesOf = async (rows: UniformCollection<DataOf<typeof counted>>) =>
    (await rowDataOf(rows.orderedBy("name"))).map(({ name }) => name);
  const sortedCountsOf = async (rows: UniformCollection<DataOf<typeof counted>>) =>
    (await rowDataOf(rows.orderedBy("n"))).map(({ n }) => n);

  it("are each given once when gone through", async () => {
    const store = newStore();
    await recordIn(store, [first, second, third], schemas);
    const names = (await rowDataOf(countedNotes.boundTo(await store.snapshot()))).map(({ name }) => name);
    expect(names.sort()).toEqual(["a", "b", "c"]);
  });

  it("are counted, all of them and those of them that hold a value", async () => {
    const store = newStore();
    await recordIn(store, [first, second, third], schemas);
    const rows = countedNotes.boundTo(await store.snapshot());
    expect(await rows.memberCount()).toBe(3);
    expect(await rows.rowsWhere("n", 2).memberCount()).toBe(1);
    expect(await rows.rowsWhere("n", 4).memberCount()).toBe(0);
  });

  it("are the same in each order", async () => {
    const store = newStore();
    await recordIn(store, [first, second, third], schemas);
    const rows = countedNotes.boundTo(await store.snapshot());
    expect(await rowDataOf(rows.orderedBy("name"))).toEqual([
      { name: "a", n: 3 },
      { name: "b", n: 2 },
      { name: "c", n: 1 },
    ]);
    expect(await rowDataOf(rows.orderedBy("n"))).toEqual([
      { name: "c", n: 1 },
      { name: "b", n: 2 },
      { name: "a", n: 3 },
    ]);
  });

  it("are put in each order with the rows given since an earlier reading", async () => {
    const store = newStore();
    await recordIn(store, [first], schemas);
    expect(await sortedNamesOf(countedNotes.boundTo(await store.snapshot()))).toEqual(["a"]);
    await recordIn(store, [second]);
    expect(await sortedCountsOf(countedNotes.boundTo(await store.snapshot()))).toEqual([1, 3]);
    await recordIn(store, [third]);
    const rows = countedNotes.boundTo(await store.snapshot());
    expect(await sortedNamesOf(rows)).toEqual(["a", "b", "c"]);
    expect(await sortedCountsOf(rows)).toEqual([1, 2, 3]);
  });

  it("keep to their snapshot, in an order asked for after a later one gave more", async () => {
    const store = newStore();
    await recordIn(store, [first], schemas);
    const rows = countedNotes.boundTo(await store.snapshot());
    await recordIn(store, [second]);
    expect(await sortedNamesOf(countedNotes.boundTo(await store.snapshot()))).toEqual(["a", "c"]);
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
    encodeObject(note, { attachments: blobs.map((blob) => new LinkValue(linkOf(blob))) });

  it("holds the rows of a blob of its schema that is not recorded, however deep in a recorded object's closure", async () => {
    const deep = encodeObject(tag, { names: ["deep"] });
    const near = encodeObject(tag, { names: ["near"], of: new LinkValue(deep.link) });
    const store = newStore();
    await recordIn(store, [carrying(near.bytes)], [deep.bytes, near.bytes, ...schemas]);
    expect(await namesOf(tagNames.boundTo(await store.snapshot()))).toEqual(["deep", "near"]);
    const recordedTagNames = indexOverObjects(recordedStatements, tag, named, namedOf);
    expect(await namesOf(recordedTagNames.boundTo(await store.snapshot()))).toEqual([]);
  });

  it("holds the rows of a root of its schema, and of no blob of another schema", async () => {
    const store = new Store(new SqliteBackend());
    await store.write(
      batchOf([encodeObject(tag, { names: ["tag"] }), encodeObject(note, { names: ["note"] })], schemas),
    );
    expect(await namesOf(tagNames.boundTo(await store.snapshot()))).toEqual(["tag"]);
  });

  it("holds no rows of a blob of the batch that the write did not keep", async () => {
    const store = new Store(new SqliteBackend());
    await store.write(
      batchOf([encodeObject(note, {})], [encodeObject(tag, { names: ["outside the closure"] }).bytes, ...schemas]),
    );
    expect(await namesOf(tagNames.boundTo(await store.snapshot()))).toEqual([]);
  });

  it.each([
    ["bytes that are not CBOR", new Uint8Array([0xff, 0xfe])],
    ["text", new TextEncoder().encode("an image")],
    ["CBOR that is not an object", Uint8Array.of(0x82, 1, 2)],
    ["a map under no tag of an object", Uint8Array.of(0xa1, 0x61, 0x61, 1)],
  ])("holds no rows of %s, which it does not fail on", async (_, blob) => {
    const other = encodeObject(tag, { names: ["other"] });
    const store = new Store(new SqliteBackend());
    await store.write(batchOf([carrying(blob, other.bytes)], [blob, other.bytes, ...schemas]));
    expect(await namesOf(tagNames.boundTo(await store.snapshot()))).toEqual(["other"]);
    expect(await failuresOf(tagNames.boundTo(await store.snapshot()))).toEqual([]);
  });

  it("gives no row of a blob that names its schema and does not fit it, which is no failure", async () => {
    const strict = encodeSchema<Entry>({ title: "Named", fields: { name: string(), names: array(string()) } });
    const misfit = objectFormat.encode(new ObjectValue(strict.link, { names: ["misfit"] }));
    const fitting = encodeObject(strict, { name: "a", names: ["fitting"] });
    const store = new Store(new SqliteBackend());
    await store.write(batchOf([carrying(misfit, fitting.bytes)], [misfit, fitting.bytes, strict.bytes, ...schemas]));
    const index = indexOverObjects(heldObjectsOf(strict), strict, named, namedOf);
    expect(await namesOf(index.boundTo(await store.snapshot()))).toEqual(["fitting"]);
    expect(await failuresOf(index.boundTo(await store.snapshot()))).toEqual([]);
  });

  describe("whose rows throw on a blob", () => {
    const [unreadable, readable] = [encodeObject(tag, { names: ["unreadable"] }), encodeObject(tag, { names: ["a"] })];
    const readableNamedOf = (object: { readonly data: Entry }) => {
      const rows = namedOf(object);
      if (rows[0]?.name === "unreadable") throw new Error("does not read");
      return rows;
    };

    async function storeHoldingBoth() {
      const store = new Store(new SqliteBackend());
      await store.write(batchOf([unreadable, readable], schemas));
      return store;
    }

    it("fails on the blob its rows throw on, and still gives the rows of the other blobs", async () => {
      const store = await storeHoldingBoth();
      const index = indexOverObjects(heldObjectsOf(tag), tag, named, readableNamedOf);
      expect(await namesOf(index.boundTo(await store.snapshot()))).toEqual(["a"]);
      expect(await failuresOf(index.boundTo(await store.snapshot()))).toEqual([
        { input: unreadable.link, error: "does not read" },
      ]);
    });

    it("keeps no row that its rows gave of the blob before they threw", async () => {
      const index = indexOverObjects(heldObjectsOf(tag), tag, named, function* (object) {
        yield* namedOf(object);
        readableNamedOf(object);
      });
      expect(await namesOf(index.boundTo(await (await storeHoldingBoth()).snapshot()))).toEqual(["a"]);
    });
  });

  it("fails on a blob when the data of a row of it does not fit the schema of the index", async () => {
    const misfit = encodeObject(tag, { n: 1 });
    const store = new Store(new SqliteBackend());
    await store.write(batchOf([encodeObject(tag, { names: ["a"] }), misfit], schemas));
    const index = indexOverObjects(heldObjectsOf(tag), tag, named, (object) => [
      ...namedOf(object),
      ...(object.data.n === undefined ? [] : [{ name: object.data.n as unknown as string }]),
    ]);
    expect(await namesOf(index.boundTo(await store.snapshot()))).toEqual(["a"]);
    expect((await failuresOf(index.boundTo(await store.snapshot()))).map(({ input }) => input)).toEqual([misfit.link]);
  });

  describe("on a store that fails", () => {
    const attachment = new TextEncoder().encode("an attachment");
    const other = encodeObject(tag, { names: ["other"] });
    const nested = encodeObject(tag, { names: ["nested"] });
    const reaching = encodeObject(tag, { names: ["reaching"], of: new LinkValue(nested.link) });
    const carrier = carrying(attachment, other.bytes, reaching.bytes);

    async function storeGiving(failingLink: Link<unknown>, give: () => Promise<Uint8Array | undefined>) {
      const failing = { isOn: true };
      const store = new Store(
        backendGetting((link, readStoredBytes) => (failing.isOn && link === failingLink ? give() : readStoredBytes())),
      );
      await store.write(batchOf([carrier], [attachment, other.bytes, nested.bytes, reaching.bytes, ...schemas]));
      return { store, failing };
    }

    it.each([
      ["an object of its schema", other.link],
      ["a blob of no schema", linkOf(attachment)],
      ["an object of another schema", carrier.link],
    ])("is not filled when the store throws for %s, and a later reading reads the blob", async (_, link) => {
      const diskError = new Error("the disk is gone");
      const { store, failing } = await storeGiving(link, () => Promise.reject(diskError));
      await expect(rowDataOf(tagNames.boundTo(await store.snapshot()))).rejects.toBe(diskError);
      failing.isOn = false;
      expect(await namesOf(tagNames.boundTo(await store.snapshot()))).toEqual(["nested", "other", "reaching"]);
    });

    it("is not filled over a collection object when the store throws for a member, and the members are still counted", async () => {
      const diskError = new Error("the disk is gone");
      const { store, failing } = await storeGiving(other.link, () => Promise.reject(diskError));
      const collection = collectionOf([other.link, reaching.link].sort());
      await store.write(batchOf([collection], blobsOf(collection)));
      const members = await store.heldCollection(collection.link);
      expect(await members.memberCount()).toBe(2);
      await expect(rowDataOf(tagNames.boundTo(members))).rejects.toBe(diskError);
      failing.isOn = false;
      expect(await namesOf(tagNames.boundTo(members))).toEqual(["other", "reaching"]);
    });

    it("is not filled when the store does not hold a blob that it lists", async () => {
      const { store } = await storeGiving(other.link, async () => undefined);
      await expect(rowDataOf(tagNames.boundTo(await store.snapshot()))).rejects.toThrow(
        `${other.link} is read of a store that gives no blob for ${other.link} of its closure`,
      );
    });

    it("is not filled when the store holds another blob under a link", async () => {
      const { store } = await storeGiving(other.link, async () => nested.bytes);
      await expect(rowDataOf(tagNames.boundTo(await store.snapshot()))).rejects.toThrow(
        `another blob under ${other.link}`,
      );
    });
  });

  describe("read of a later snapshot", () => {
    const [firstTag, secondTag] = [encodeObject(tag, { names: ["x"] }), encodeObject(tag, { names: ["y"] })];
    const [first, second] = [
      encodeObject(note, { names: ["a"], of: new LinkValue(firstTag.link) }),
      encodeObject(note, { names: ["b"], of: new LinkValue(secondTag.link) }),
    ];

    it("reads the blobs put since the last reading with their closures, and no other blob", async () => {
      const requestedLinks: Link<unknown>[] = [];
      const store = new Store(backendNoting(requestedLinks));
      await store.write(batchOf([first], [firstTag.bytes, ...schemas]));
      expect(await namesOf(tagNames.boundTo(await store.snapshot()))).toEqual(["x"]);
      await store.write(batchOf([second], [secondTag.bytes]));
      requestedLinks.length = 0;
      expect(await namesOf(tagNames.boundTo(await store.snapshot()))).toEqual(["x", "y"]);
      const requestedBlobs = [...requestedLinks];
      const closureOfSecond = await store.closure(second.link);
      expect(requestedBlobs).toEqual(expect.arrayContaining([second.link, secondTag.link]));
      expect(requestedBlobs.filter((link) => !closureOfSecond.has(link))).toEqual([]);
    });

    it("goes on from the last reading that went through, after one that fails", async () => {
      const requestedLinks: Link<unknown>[] = [];
      const diskError = new Error("the disk is gone");
      let isGone = false;
      const store = new Store(
        backendGetting((link, readStoredBytes) => {
          if (isGone) return Promise.reject(diskError);
          requestedLinks.push(link);
          return readStoredBytes();
        }),
      );
      await store.write(batchOf([first], [firstTag.bytes, ...schemas]));
      await rowDataOf(tagNames.boundTo(await store.snapshot()));
      await store.write(batchOf([second], [secondTag.bytes]));
      isGone = true;
      await expect(rowDataOf(tagNames.boundTo(await store.snapshot()))).rejects.toBe(diskError);
      isGone = false;
      requestedLinks.length = 0;
      expect(await namesOf(tagNames.boundTo(await store.snapshot()))).toEqual(["x", "y"]);
      expect(requestedLinks).not.toContain(firstTag.link);
    });

    it("takes in the blobs that another store on the same backend writes", async () => {
      const backend = new SqliteBackend();
      const [store, other] = [new Store(backend), new Store(backend)];
      await store.write(batchOf([first], [firstTag.bytes, ...schemas]));
      expect(await namesOf(tagNames.boundTo(await store.snapshot()))).toEqual(["x"]);
      await other.write(batchOf([second], [secondTag.bytes]));
      expect(await namesOf(tagNames.boundTo(await store.snapshot()))).toEqual(["x", "y"]);
    });

    it("goes on with records and with blobs each from where it left off, in a union with an index of records", async () => {
      const requestedLinks: Link<unknown>[] = [];
      const store = newStore(backendNoting(requestedLinks));
      const union = noteNames.union(tagNames);
      await recordIn(store, [first], [firstTag.bytes, ...schemas]);
      expect(await namesOf(union.boundTo(await store.snapshot()))).toEqual(["a", "x"]);
      await recordIn(store, [second], [secondTag.bytes]);
      requestedLinks.length = 0;
      expect(await namesOf(union.boundTo(await store.snapshot()))).toEqual(["a", "b", "x", "y"]);
      expect(requestedLinks).toContain(second.link);
      expect(requestedLinks).toContain(secondTag.link);
      expect(requestedLinks).not.toContain(first.link);
      expect(requestedLinks).not.toContain(firstTag.link);
    });
  });
});

describe("an index over every blob held", () => {
  const blobSizeSchema = schema("Sized", { blob: link(), size: integer() });
  const blobSizes = indexOver(heldBlobs, blobSizeSchema, "blob sizes", ({ link, bytes }) => [
    { blob: new LinkValue(link), size: bytes.length },
  ]);
  const sizesIn = async (store: Pick<Store, "snapshot">) =>
    (await rowDataOf(blobSizes.boundTo(await store.snapshot()))).map(({ blob, size }) => [blob.link, size]).sort();
  // A blob that two schemas share is held once.
  const sizesOf = (...blobs: readonly Uint8Array[]) =>
    [...new Map(blobs.map((blob) => [linkOf(blob), blob.length]))].sort();
  const text = new TextEncoder().encode("an image");
  const first = encodeObject(tag, { names: ["a"] });
  const second = encodeObject(note, { attachments: [new LinkValue(linkOf(text))] });

  it("holds the rows of each blob by its link and bytes, an object of any schema and what is not an object", async () => {
    const store = newStore();
    await store.write(batchOf([first, second], [text, ...schemas]));
    expect(await sizesIn(store)).toEqual(sizesOf(first.bytes, second.bytes, text, ...schemas));
    expect(await failuresOf(blobSizes.boundTo(await store.snapshot()))).toEqual([]);
  });

  it("reads only the blobs put since the last reading", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const store = new Store(backendNoting(requestedLinks));
    await store.write(batchOf([first], tag.blobs));
    expect(await sizesIn(store)).toEqual(sizesOf(first.bytes, ...tag.blobs));
    await store.write(batchOf([second], [text, ...note.blobs]));
    requestedLinks.length = 0;
    expect(await sizesIn(store)).toEqual(sizesOf(first.bytes, second.bytes, text, ...schemas));
    expect(requestedLinks).not.toContain(first.link);
    expect(requestedLinks).toContain(linkOf(text));
  });
});

describe("the rows of an index bound to a snapshot", () => {
  const tagNames: NameIndex = indexOverObjects(heldObjectsOf(tag), tag, named, namedOf);
  const [firstTag, secondTag] = [encodeObject(tag, { names: ["x"] }), encodeObject(tag, { names: ["y"] })];
  const [first, second] = [
    encodeObject(note, { names: ["a"], of: new LinkValue(firstTag.link) }),
    encodeObject(note, { names: ["b"], of: new LinkValue(secondTag.link) }),
  ];

  async function blobCountOf(store: Store): Promise<number> {
    let count = 0;
    for await (const _ of store.blobs()) count++;
    return count;
  }

  it("say how many blobs the store held when the snapshot was taken", async () => {
    const store = newStore();
    await recordIn(store, [first], [firstTag.bytes, ...schemas]);
    const heldCount = await blobCountOf(store);
    expect(noteNames.boundTo(await store.snapshot()).blobCount).toBe(heldCount);
    const attachment = new TextEncoder().encode("an attachment");
    await store.write({ roots: [linkOf(attachment)], blobs: [attachment] });
    const rows = noteNames.boundTo(await store.snapshot());
    expect(await namesOf(rows)).toEqual(["a"]);
    expect(rows.blobCount).toBe(heldCount + 1);
    expect(noteNames.boundTo(await store.snapshot()).blobCount).toBe(heldCount + 1);
  });

  it("are those of the blobs they count, though more are written while an index of records and of blobs is read", async () => {
    let writeAfterCounting: (() => Promise<void>) | undefined;
    const backend = new (class extends SqliteBackend {
      override async blobCount() {
        const blobCount = await super.blobCount();
        const write = writeAfterCounting;
        writeAfterCounting = undefined;
        await write?.();
        return blobCount;
      }
    })();
    const [writer, store] = [newStore(backend), newStore(backend)];
    const union = noteNames.union(tagNames);
    await recordIn(writer, [first], [firstTag.bytes, ...schemas]);
    const heldCount = await blobCountOf(writer);
    writeAfterCounting = () => recordIn(writer, [second], [secondTag.bytes]);
    const rows = union.boundTo(await store.snapshot());
    expect(await namesOf(rows)).toEqual(["a", "x"]);
    expect(rows.blobCount).toBe(heldCount);
    const laterRows = union.boundTo(await store.snapshot());
    expect(await namesOf(laterRows)).toEqual(["a", "b", "x", "y"]);
    expect(laterRows.blobCount).toBe(await blobCountOf(writer));
  });
});

describe("an index over another index", () => {
  const upperNames: NameIndex = indexOverRows(noteNames, named, ({ data }) => [{ name: data.name.toUpperCase() }]);
  const [first, second] = [encodeObject(note, { names: ["a"] }), encodeObject(note, { names: ["b"] })];

  it("holds the rows that its rows give of each row of the other index", async () => {
    const store = newStore();
    await recordIn(store, [encodeObject(note, { names: ["b", "a"] })], schemas);
    expect(await namesOf(upperNames.boundTo(await store.snapshot()))).toEqual(["A", "B"]);
    expect(await namesOf(noteNames.boundTo(await store.snapshot()))).toEqual(["a", "b"]);
  });

  it("holds no rows of an object of the schema of those rows that the store holds", async () => {
    const [listed, unlisted] = [encodeObject(named, { name: "listed" }), encodeObject(named, { name: "unlisted" })];
    const store = newStore();
    await recordIn(
      store,
      [first, listed, encodeObject(note, { of: new LinkValue(unlisted.link) })],
      [unlisted.bytes, named.bytes, ...schemas],
    );
    expect(await namesOf(upperNames.boundTo(await store.snapshot()))).toEqual(["A"]);
  });

  it("leaves its rows and those it reads out of the store, and out of an index over the blobs of their schema", async () => {
    const store = newStore();
    await recordIn(store, [first], [named.bytes, ...schemas]);
    const rows = [noteNames.boundTo(await store.snapshot()), upperNames.boundTo(await store.snapshot())];
    for (const each of rows) for await (const { link } of each) expect(await store.get(link)).toBeUndefined();
    const namedBlobs = indexOverObjects(heldObjectsOf(named), named, named, ({ data }) => [data]);
    expect(await namesOf(namedBlobs.boundTo(await store.snapshot()))).toEqual([]);
  });

  it("reads through the indexes it is over: their rows by link, and what those link to from the store", async () => {
    const traced = schema("Traced", { name: string(), from: link() });
    const tracedNotes = indexOverObjects(recordedStatements, note, traced, ({ link, data }) =>
      (data.names ?? []).map((name) => ({ name, from: new LinkValue(link) })),
    );
    const tracedRows = indexOverRows(tracedNotes, traced, ({ link, data }) => [
      { name: data.name.toUpperCase(), from: new LinkValue(link) },
    ]);
    const sources = indexOverRows(tracedRows, named, async function* ({ data }, reader) {
      const row = await readObject(reader, data.from.link, traced);
      const record = await readObject(reader, row.data.from.link, note);
      yield { name: `${data.name} from ${row.data.name} of ${record.data.n}` };
    });
    const store = newStore();
    await recordIn(store, [encodeObject(note, { names: ["a", "b"], n: 1 })], schemas);
    expect(await namesOf(sources.boundTo(await store.snapshot()))).toEqual(["A from a of 1", "B from b of 1"]);
  });

  it("reads the closure of a row through the indexes it is over, with the schemas of their rows, which the store does not hold", async () => {
    const traced = schema("Traced", { name: string(), from: link() });
    const retraced = schema("Retraced", { name: string(), from: link() });
    const tracedNotes = indexOverObjects(recordedStatements, note, traced, ({ link, data }) =>
      (data.names ?? []).map((name) => ({ name, from: new LinkValue(link) })),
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
    const store = newStore();
    await recordIn(store, [first], schemas);
    expect(await namesOf(closures.boundTo(await store.snapshot()))).toEqual(["A"]);
    expect(closure).toEqual(
      new Set([retracedRow.link, retraced.link, tracedRow.link, traced.link, first.link, note.link, rootSchema.link]),
    );
    for (const { link } of [retraced, traced]) expect(await store.get(link)).toBeUndefined();
  });

  it("holds its rows with those of an index of records, in a union", async () => {
    const store = newStore();
    await recordIn(store, [first, encodeObject(tag, { names: ["t"] })], schemas);
    const union = upperNames.union(indexOverObjects(recordedStatements, tag, named, namedOf));
    expect(await namesOf(union.boundTo(await store.snapshot()))).toEqual(["A", "t"]);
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
      const store = newStore();
      await recordIn(store, [first], schemas);
      expect(await namesOf(index.boundTo(await store.snapshot()))).toEqual(["A"]);
      await recordIn(store, [second]);
      expect(await namesOf(index.boundTo(await store.snapshot()))).toEqual(["A", "B"]);
      expect(readNames).toEqual(["a", "b"]);
    });

    it("reads each recorded object once for the other index and each index over it", async () => {
      const requestedLinks: Link<unknown>[] = [];
      const store = newStore(backendNoting(requestedLinks));
      await recordIn(store, [first], schemas);
      await listRecordsOf(store);
      requestedLinks.length = 0;
      await rowDataOf(upperNames.boundTo(await store.snapshot()));
      await rowDataOf(noteNames.boundTo(await store.snapshot()));
      await rowDataOf(upperNamesNoting([]).boundTo(await store.snapshot()));
      expect(requestedLinks.filter((link) => link === first.link)).toHaveLength(1);
    });
  });
});

describe("an index over the blobs that the rows of another index link to", () => {
  const cardSchema = schema("Card Link", { card: link(), by: string() });
  const noteCards = indexOverObjects(recordedStatements, note, cardSchema, ({ data }) =>
    data.card === undefined ? [] : [{ card: data.card, by: data.names?.[0] ?? "" }],
  );
  const blobSizeSchema = schema("Sized", { blob: link(), size: integer() });
  const sizesOver = (index: typeof noteCards) =>
    indexOver(index.linksAt("card"), blobSizeSchema, "blob sizes", ({ link, bytes }) => [
      { blob: new LinkValue(link), size: bytes.length },
    ]);
  const cardSizes = sizesOver(noteCards);
  const sizesIn = async (store: Pick<Store, "snapshot">, index = cardSizes) =>
    (await rowDataOf(index.boundTo(await store.snapshot()))).map(({ blob, size }) => [blob.link, size]).sort();
  const sizesOf = (...blobs: readonly Uint8Array[]) => blobs.map((blob) => [linkOf(blob), blob.length]).sort();
  const image = new TextEncoder().encode("an image");
  const card = encodeObject(tag, { name: "Alice" });
  const noteOf = (target: Link<unknown>, by: string) =>
    encodeObject(note, { card: new LinkValue(target), names: [by] });

  it("holds the rows of each blob linked to, an object of any schema and what is not an object", async () => {
    const store = newStore();
    await recordIn(store, [noteOf(card.link, "a"), noteOf(linkOf(image), "b")], [card.bytes, image, ...schemas]);
    expect(await sizesIn(store)).toEqual(sizesOf(card.bytes, image));
    expect(await failuresOf(cardSizes.boundTo(await store.snapshot()))).toEqual([]);
  });

  it("holds no rows of a blob that the store holds and no row links to", async () => {
    const store = newStore();
    const unrecorded = noteOf(linkOf(image), "sent");
    await store.write(batchOf([unrecorded, card], [image, ...schemas]));
    await recordIn(store, [encodeObject(note, { about: new LinkValue(card.link) })]);
    expect(await sizesIn(store)).toEqual([]);
  });

  it("reads a blob once, however many rows link to it", async () => {
    const readLinks: Link<unknown>[] = [];
    const index = indexOver(
      noteCards.linksAt("card"),
      blobSizeSchema,
      "blob sizes, noting each read",
      ({ link, bytes }) => {
        readLinks.push(link);
        return [{ blob: new LinkValue(link), size: bytes.length }];
      },
    );
    const store = newStore();
    await recordIn(store, [noteOf(card.link, "a"), noteOf(card.link, "b")], [card.bytes, ...schemas]);
    expect(await sizesIn(store, index)).toEqual(sizesOf(card.bytes));
    expect(readLinks).toEqual([card.link]);
  });

  it("reads each blob once for the indexes of a union that read the same links of the same index", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const store = newStore(backendNoting(requestedLinks));
    await recordIn(store, [noteOf(card.link, "a")], [card.bytes, ...schemas]);
    await rowDataOf(noteCards.boundTo(await store.snapshot()));
    requestedLinks.length = 0;
    const lengths = indexOver(noteCards.linksAt("card"), blobSizeSchema, "link lengths", ({ link }) => [
      { blob: new LinkValue(link), size: link.length },
    ]);
    expect(await sizesIn(store, cardSizes.union(lengths))).toHaveLength(2);
    expect(requestedLinks.filter((link) => link === card.link)).toHaveLength(1);
  });

  it("reads of a later snapshot only the blobs that rows have linked to since", async () => {
    const readLinks: Link<unknown>[] = [];
    const index = indexOver(
      noteCards.linksAt("card"),
      blobSizeSchema,
      "blob sizes, noting each read",
      ({ link, bytes }) => {
        readLinks.push(link);
        return [{ blob: new LinkValue(link), size: bytes.length }];
      },
    );
    const store = newStore();
    await recordIn(store, [noteOf(card.link, "a")], [card.bytes, ...schemas]);
    expect(await sizesIn(store, index)).toEqual(sizesOf(card.bytes));
    await recordIn(store, [noteOf(linkOf(image), "b"), noteOf(card.link, "c")], [image]);
    readLinks.length = 0;
    expect(await sizesIn(store, index)).toEqual(sizesOf(card.bytes, image));
    expect(readLinks).toEqual([linkOf(image)]);
  });

  it("is given no blob of a later snapshot where nothing was put since", async () => {
    const readLinks: Link<unknown>[] = [];
    const index = indexOver(
      noteCards.linksAt("card"),
      blobSizeSchema,
      "blob sizes, noting each read",
      ({ link, bytes }) => {
        readLinks.push(link);
        return [{ blob: new LinkValue(link), size: bytes.length }];
      },
    );
    const store = newStore();
    await recordIn(store, [noteOf(card.link, "a")], [card.bytes, ...schemas]);
    expect(await sizesIn(store, index)).toEqual(sizesOf(card.bytes));
    readLinks.length = 0;
    expect(await sizesIn(store, index)).toEqual(sizesOf(card.bytes));
    expect(readLinks).toEqual([]);
  });

  it("has as the input of a failure the blob that its rows throw on, and not the row that links to it", async () => {
    const index = indexOver(
      noteCards.linksAt("card"),
      blobSizeSchema,
      "blob sizes, of all but the card",
      ({ link, bytes }) => {
        if (link === card.link) throw new Error("does not read");
        return [{ blob: new LinkValue(link), size: bytes.length }];
      },
    );
    const store = newStore();
    await recordIn(store, [noteOf(card.link, "a"), noteOf(linkOf(image), "b")], [card.bytes, image, ...schemas]);
    expect(await sizesIn(store, index)).toEqual(sizesOf(image));
    expect(await failuresOf(index.boundTo(await store.snapshot()))).toEqual([
      { input: card.link, error: "does not read" },
    ]);
  });

  it("has among its results no failure of the index that gives the rows", async () => {
    const readableCards = indexOverObjects(recordedStatements, note, cardSchema, ({ data }) => {
      if (data.card === undefined) throw new Error("does not read");
      return [{ card: data.card, by: "" }];
    });
    const unreadable = encodeObject(note, { names: ["unreadable"] });
    const store = newStore();
    await recordIn(store, [unreadable, noteOf(card.link, "a")], [card.bytes, ...schemas]);
    expect(await failuresOf(sizesOver(readableCards).boundTo(await store.snapshot()))).toEqual([]);
    expect(await failuresOf(readableCards.boundTo(await store.snapshot()))).toEqual([
      { input: unreadable.link, error: "does not read" },
    ]);
  });

  it("reads a row of an index that the rows link to, which the store does not hold", async () => {
    const tracedSchema = schema("Traced Name", { name: string(), row: link() });
    const tracedNames = indexOverRows(noteNames, tracedSchema, ({ link, data }) => [
      { name: data.name, row: new LinkValue(link) },
    ]);
    const index = indexOver(tracedNames.linksAt("row"), blobSizeSchema, "blob sizes", ({ link, bytes }) => [
      { blob: new LinkValue(link), size: bytes.length },
    ]);
    const store = newStore();
    await recordIn(store, [encodeObject(note, { names: ["a"] })], schemas);
    const row = encodeObject(named, { name: "a" });
    expect(await sizesIn(store, index)).toEqual(sizesOf(row.bytes));
    expect(await store.get(row.link)).toBeUndefined();
  });

  describe("where a row links to a blob outside the closure of what it is read of", () => {
    const read = encodeObject(note, { names: ["a"] });
    const failure = {
      input: read.link,
      error: `a row of ${read.link} links to ${linkOf(image)}, which is not in its closure`,
    };

    it("has a failure of what was read and no row of it, whether or not the store holds the blob", async () => {
      const imageCards = indexOverObjects(recordedStatements, note, cardSchema, () => [
        { card: new LinkValue(linkOf(image)), by: "" },
      ]);
      const store = newStore();
      await recordIn(store, [read], schemas);
      expect(await rowDataOf(imageCards.boundTo(await store.snapshot()))).toEqual([]);
      expect(await failuresOf(imageCards.boundTo(await store.snapshot()))).toEqual([failure]);
      const holdingStore = newStore();
      await holdingStore.write({ roots: [linkOf(image)], blobs: [image] });
      await recordIn(holdingStore, [read], schemas);
      expect(await rowDataOf(imageCards.boundTo(await holdingStore.snapshot()))).toEqual([]);
      expect(await failuresOf(imageCards.boundTo(await holdingStore.snapshot()))).toEqual([failure]);
      expect(await sizesIn(holdingStore, sizesOver(imageCards))).toEqual([]);
    });

    it("has none of the rows of what was read, where another of them links to a blob in the closure", async () => {
      const cards = indexOverObjects(recordedStatements, note, cardSchema, ({ link }) => [
        { card: new LinkValue(link), by: "" },
        { card: new LinkValue(linkOf(image)), by: "" },
      ]);
      const store = newStore();
      await recordIn(store, [read], schemas);
      expect(await rowDataOf(cards.boundTo(await store.snapshot()))).toEqual([]);
      expect(await failuresOf(cards.boundTo(await store.snapshot()))).toEqual([failure]);
    });

    it("has a failure of what was read where the blob is the schema of the rows", async () => {
      const schemaCards = indexOverObjects(recordedStatements, note, cardSchema, () => [
        { card: new LinkValue(cardSchema.link), by: "" },
      ]);
      const store = newStore();
      await recordIn(store, [read], schemas);
      expect(await rowDataOf(schemaCards.boundTo(await store.snapshot()))).toEqual([]);
      expect(await failuresOf(schemaCards.boundTo(await store.snapshot()))).toEqual([
        { input: read.link, error: `a row of ${read.link} links to ${cardSchema.link}, which is not in its closure` },
      ]);
    });
  });

  it("is refused where a row may hold no link under the field", () => {
    const optionalCards = indexOverObjects(recordedStatements, note, note, ({ data }) => [data]);
    // @ts-expect-error: a row holds text under `by`
    expect(() => noteCards.linksAt("by")).toThrow("a row of Card Link may hold no link under by");
    // @ts-expect-error: a row may leave `card` out
    expect(() => optionalCards.linksAt("card")).toThrow("a row of Note may hold no link under card");
    const cardLinks = indexOverObjects(recordedStatements, note, schema("Card Only", { card: link() }), () => []);
    // The compiler takes a name typed as a string where every field of the rows is a link.
    const misspelled: string = "crad";
    expect(() => cardLinks.linksAt(misspelled)).toThrow("a row of Card Only may hold no link under crad");
  });
});
