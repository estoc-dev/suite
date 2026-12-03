import {
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  readObject,
  readObjectNaming,
} from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  heldObjectsOf,
  indexOver,
  joinedBatch,
  RefusedBatch,
  recordedStatements,
  recordedWrittenObjects,
  recordSchema,
  SqliteBackend,
  Store,
  sendableBlobs,
  writtenObjectSchema,
  writtenObjectsOf,
} from "../src/index.ts";
import { memoryDatabases } from "./databases.ts";
import {
  failuresOf,
  functionGiving,
  functionsMade,
  heldLinksIn,
  indexOverObjects,
  readingOf,
  recordedStatementsIn,
} from "./objects.ts";

const cardSchema = schema("Card", { name: string() });
const takenSchema = schema("Taken", { card: link(), at: integer() });
const shownSchema = schema("Shown", { card: link() });
const card = (name: string) => encodeObject(cardSchema, { name });
const taken = (of: { readonly link: Link<unknown> }, at: number) =>
  encodeObject(takenSchema, { card: new LinkValue(of.link), at });
const utf8 = (text: string) => new TextEncoder().encode(text);
const recordOf = (statement: { readonly link: Link<unknown> }) =>
  encodeObject(recordSchema, { object: new LinkValue(statement.link as Link<EncodedObject>) });
const batchOf = (statements: readonly EncodedObject[], blobs: readonly Uint8Array[] = []) => ({
  statements: statements.map(({ link }) => link),
  blobs: [...statements.map(({ bytes }) => bytes), ...blobs],
});

function sides() {
  const backend = new SqliteBackend(memoryDatabases());
  return { backend, store: new Store(backend, functionsMade()) };
}

async function listOf<T>(links: AsyncIterable<T>): Promise<T[]> {
  const listed: T[] = [];
  for await (const link of links) listed.push(link);
  return listed;
}

const namedSchema = schema("Named", { name: string(), at: integer() });
const takenNames = indexOverObjects(recordedStatements, takenSchema, namedSchema, async function* ({ data }, reader) {
  yield { name: (await readObject(reader, data.card.link, cardSchema)).data.name, at: data.at };
});

async function namesIn(store: Store, index = takenNames): Promise<string[]> {
  const names: string[] = [];
  for await (const { data } of index.boundTo(await store.snapshot()).orderedBy("at")) names.push(data.name);
  return names;
}

describe("records", () => {
  it("are listed by their statements in the order they were written, which the store gives as any blob", async () => {
    const { store } = sides();
    const [alice, bob] = [card("Alice"), card("Bob")];
    await store.commit({ roots: [alice.link, bob.link], blobs: [alice.bytes, bob.bytes, ...cardSchema.blobs] });
    const [first, second] = [taken(bob, 1), taken(alice, 2)];
    await store.commit(batchOf([first], [...takenSchema.blobs]));
    await store.commit(batchOf([second]));
    expect(await store.get(first.link)).toEqual(first.bytes);
    expect(await recordedStatementsIn(store)).toEqual([first.link, second.link]);
    expect(await heldLinksIn(store)).toContain(first.link);
  });

  it("are listed once each, however often a statement is recorded", async () => {
    const { store } = sides();
    const alice = card("Alice");
    await store.commit({ roots: [alice.link], blobs: [alice.bytes, ...cardSchema.blobs] });
    const statement = taken(alice, 1);
    await store.commit(batchOf([statement, statement], [...takenSchema.blobs]));
    await store.commit(batchOf([statement]));
    expect(await recordedStatementsIn(store)).toEqual([statement.link]);
  });

  it("are listed by another store on the same backend", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    await store.commit(batchOf([statement], [alice.bytes, ...cardSchema.blobs, ...takenSchema.blobs]));
    expect(await recordedStatementsIn(new Store(backend))).toEqual([statement.link]);
  });

  it("are read once: listing them again asks the store for nothing, and one recorded later is read without those before it that are not in its closure", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const store = new Store(
      new (class extends SqliteBackend {
        override get(link: Link<unknown>) {
          requestedLinks.push(link);
          return super.get(link);
        }
      })(memoryDatabases()),
    );
    const alice = card("Alice");
    const first = taken(alice, 1);
    await store.commit(batchOf([first], [alice.bytes, ...cardSchema.blobs, ...takenSchema.blobs]));
    await recordedStatementsIn(store);
    requestedLinks.length = 0;
    await recordedStatementsIn(store);
    expect(requestedLinks).toEqual([]);
    const second = taken(alice, 2);
    await store.commit(batchOf([second]));
    await recordedStatementsIn(store);
    expect(requestedLinks).toContain(second.link);
    expect(requestedLinks).not.toContain(first.link);
    expect(requestedLinks).not.toContain(recordOf(first).link);
  });

  it("are, of a snapshot, those recorded when it was taken, though more are recorded meanwhile", async () => {
    let recordAfterCounting: (() => Promise<unknown>) | undefined;
    const backend = new (class extends SqliteBackend {
      override async blobCount() {
        const blobCount = await super.blobCount();
        const record = recordAfterCounting;
        recordAfterCounting = undefined;
        await record?.();
        return blobCount;
      }
    })(memoryDatabases());
    const [writer, store] = [new Store(backend), new Store(backend)];
    const [first, second] = [card("Alice"), card("Bob")];
    await writer.commit(batchOf([first], [...cardSchema.blobs]));
    const heldCount = (await heldLinksIn(writer)).length;
    recordAfterCounting = () => writer.commit(batchOf([second]));
    const snapshot = await store.snapshot();
    expect(snapshot.blobCount).toBe(heldCount);
    expect(await recordedStatements.boundTo(snapshot).members()).toEqual([first.link]);
    expect(await recordedStatementsIn(store)).toEqual([first.link, second.link]);
  });

  it("list a statement that came to the store before it was recorded", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    await store.commit({
      roots: [alice.link, statement.link],
      blobs: [alice.bytes, statement.bytes, ...cardSchema.blobs, ...takenSchema.blobs],
    });
    expect(await recordedStatementsIn(store)).toEqual([]);
    await store.commit(batchOf([statement]));
    expect(await recordedStatementsIn(store)).toEqual([statement.link]);
  });

  it("are listed in the order of their Records, whichever of the statements the store held first", async () => {
    const { store } = sides();
    const [alice, bob] = [card("Alice"), card("Bob")];
    await store.commit({ roots: [alice.link, bob.link], blobs: [alice.bytes, bob.bytes, ...cardSchema.blobs] });
    const cards = (await heldLinksIn(store)).filter((link) => link === alice.link || link === bob.link);
    expect(cards).toEqual([alice.link, bob.link]);
    await store.commit(batchOf([bob]));
    await store.commit(batchOf([alice]));
    await store.commit(batchOf([bob]));
    expect(await recordedStatementsIn(store)).toEqual([bob.link, alice.link]);
  });

  it("are each a Record that the store writes after the closure of its statement", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    await store.commit(batchOf([statement], [alice.bytes, ...cardSchema.blobs, ...takenSchema.blobs]));
    const record = recordOf(statement);
    expect(await store.get(record.link)).toEqual(record.bytes);
    const blobs = await heldLinksIn(store);
    const closure = [...(await store.closure(statement.link)).keys()];
    expect(blobs).toContain(record.link);
    expect(blobs.slice(0, blobs.indexOf(record.link))).toEqual(expect.arrayContaining(closure));
  });

  it("keep what the batch gives of a statement's closure, and drop the rest", async () => {
    const { backend, store } = sides();
    const alice = card("Alice");
    const stray = utf8("not in the closure");
    await store.commit(batchOf([taken(alice, 1)], [alice.bytes, ...cardSchema.blobs, ...takenSchema.blobs, stray]));
    expect(await backend.has(alice.link)).toBe(true);
    expect(await backend.has(takenSchema.link)).toBe(true);
    expect(await backend.has(linkOf(stray))).toBe(false);
  });

  it("refuse a batch with a blob in a statement's closure that neither the batch nor the store holds", async () => {
    const { store } = sides();
    const absent = card("absent");
    const statement = taken(absent, 1);
    await expect(store.commit(batchOf([statement], [...takenSchema.blobs]))).rejects.toThrow(
      `${statement.link} links to ${absent.link}, which neither the batch nor the store holds`,
    );
    expect(await recordedStatementsIn(store)).toEqual([]);
  });

  it("list the Record schema as any statement, when the batch gives its blob", async () => {
    const { store } = sides();
    await store.commit({ statements: [recordSchema.link], blobs: recordSchema.blobs });
    expect(await recordedStatementsIn(store)).toEqual([recordSchema.link]);
  });

  it("refuse a batch that gives another statement and not the blob of the Record schema it records", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const refusal = store.commit({
      statements: [alice.link, recordSchema.link],
      blobs: [alice.bytes, ...cardSchema.blobs],
    });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${recordSchema.link} is recorded but is not among the blobs of the batch`);
    expect(await heldLinksIn(store)).toEqual([]);
  });

  it("refuse a statement that is not an object", async () => {
    const { store } = sides();
    const image = utf8("an image");
    const refusal = store.commit({ statements: [linkOf(image)], blobs: [image] });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${linkOf(image)} is recorded but is not an object`);
  });

  it("refuse a statement whose blob the batch does not give, though the store holds it", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    await store.commit({
      roots: [alice.link, statement.link],
      blobs: [alice.bytes, statement.bytes, ...cardSchema.blobs, ...takenSchema.blobs],
    });
    const refusal = store.commit({ statements: [statement.link], blobs: [] });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${statement.link} is recorded but is not among the blobs of the batch`);
    expect(await recordedStatementsIn(store)).toEqual([]);
  });
});

describe("a store given a batch with a Record among its blobs", () => {
  const alice = card("Alice");
  const statement = taken(alice, 1);
  const record = recordOf(statement);
  const closureBlobs = [statement.bytes, alice.bytes, ...cardSchema.blobs, ...takenSchema.blobs];
  const blobs = [record.bytes, ...recordSchema.blobs, ...closureBlobs];
  const refusal = `${record.link} is a Record, which a batch does not give`;

  it("refuses to write it, and keeps nothing of it", async () => {
    const { store } = sides();
    const written = store.commit({ roots: [record.link], blobs });
    await expect(written).rejects.toThrow(RefusedBatch);
    await expect(written).rejects.toThrow(refusal);
    expect(await heldLinksIn(store)).toEqual([]);
  });

  it("refuses to write it though no root reaches the Record", async () => {
    const { store } = sides();
    await expect(store.commit({ roots: [statement.link], blobs })).rejects.toThrow(refusal);
  });

  it("refuses to record it, though it would write the same Record", async () => {
    const { store } = sides();
    await expect(store.commit({ statements: [statement.link], blobs })).rejects.toThrow(refusal);
    expect(await recordedStatementsIn(store)).toEqual([]);
  });
});

describe("a store given a batch with roots and statements", () => {
  const [alice, bob] = [card("Alice"), card("Bob")];
  const statement = taken(bob, 1);
  const blobs = [alice.bytes, bob.bytes, statement.bytes, ...cardSchema.blobs, ...takenSchema.blobs];

  it("keeps the roots and records the statements in one put", async () => {
    let puts = 0;
    const backend = new (class extends SqliteBackend {
      override put(putBlobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<number> {
        puts += 1;
        return super.put(putBlobs);
      }
    })(memoryDatabases());
    const store = new Store(backend, functionsMade());
    await store.commit({ roots: [alice.link], statements: [statement.link], blobs });
    expect(puts).toBe(1);
    expect(await store.get(alice.link)).toEqual(alice.bytes);
    expect(await recordedStatementsIn(store)).toEqual([statement.link]);
  });

  it("keeps none of the roots when it refuses a statement", async () => {
    const { store } = sides();
    const absent = taken(card("absent"), 1);
    await expect(
      store.commit({ roots: [alice.link], statements: [absent.link], blobs: [...blobs, absent.bytes] }),
    ).rejects.toThrow(RefusedBatch);
    expect(await heldLinksIn(store)).toEqual([]);
  });

  it("takes the roots, statements and blobs of each batch joined into it", async () => {
    const { store } = sides();
    await store.commit(
      joinedBatch(
        { roots: [alice.link], blobs: [alice.bytes, ...cardSchema.blobs] },
        batchOf([statement], [bob.bytes, ...takenSchema.blobs]),
        writtenObjectsOf([alice.link], 2),
      ),
    );
    expect(await store.get(alice.link)).toEqual(alice.bytes);
    const [writtenObjectLink] = writtenObjectsOf([alice.link], 2).statements;
    expect(await recordedStatementsIn(store)).toEqual([statement.link, writtenObjectLink]);
  });
});

describe("a store given a batch that links to a Record", () => {
  const alice = card("Alice");
  const statement = taken(alice, 1);
  const record = recordOf(statement);
  const shown = encodeObject(shownSchema, { card: new LinkValue(record.link) });
  const statementBlobs = [alice.bytes, ...cardSchema.blobs, ...takenSchema.blobs];

  it("writes it once it holds the Record", async () => {
    const { store } = sides();
    await store.commit(batchOf([statement], statementBlobs));
    await store.commit({ roots: [shown.link], blobs: [shown.bytes, ...shownSchema.blobs] });
    expect(await store.get(shown.link)).toEqual(shown.bytes);
    expect(await recordedStatementsIn(store)).toEqual([statement.link]);
  });

  it("refuses to write it before it holds the Record, for a blob it does not hold", async () => {
    const { store } = sides();
    await expect(store.commit({ roots: [shown.link], blobs: [shown.bytes, ...shownSchema.blobs] })).rejects.toThrow(
      `${shown.link} links to ${record.link}, which neither the batch nor the store holds`,
    );
  });

  it("records the statement together with one that links to its Record, which it writes first", async () => {
    const { store } = sides();
    await store.commit(batchOf([statement, shown], [...statementBlobs, ...shownSchema.blobs]));
    expect(await recordedStatementsIn(store)).toEqual([statement.link, shown.link]);
    const blobs = await heldLinksIn(store);
    expect(blobs).toContain(shown.link);
    expect(blobs.slice(0, blobs.indexOf(shown.link))).toContain(record.link);
  });

  it("records a statement that links to a Record it holds", async () => {
    const { store } = sides();
    await store.commit(batchOf([statement], statementBlobs));
    await store.commit(batchOf([shown], [...shownSchema.blobs]));
    expect(await recordedStatementsIn(store)).toEqual([statement.link, shown.link]);
  });
});

describe("a store that records a statement", () => {
  it("gives the closure of the statement, and of what links to it, as of any blob", async () => {
    const { store } = sides();
    const alice = card("Alice");
    await store.commit({ roots: [alice.link], blobs: [alice.bytes, ...cardSchema.blobs] });
    const statement = taken(alice, 1);
    await store.commit(batchOf([statement], [...takenSchema.blobs]));
    const shown = encodeObject(shownSchema, { card: new LinkValue(statement.link) });
    await store.commit({ roots: [shown.link], blobs: [shown.bytes, ...shownSchema.blobs] });
    expect([...(await store.closure(statement.link)).keys()]).toEqual(
      expect.arrayContaining([statement.link, alice.link]),
    );
    expect([...(await store.closure(shown.link)).keys()]).toEqual(expect.arrayContaining([shown.link, statement.link]));
  });

  it("gives its Record among the blobs of the closure of the Record, which are not sent", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const statement = taken(alice, 1);
    await store.commit(batchOf([statement], [alice.bytes, ...cardSchema.blobs, ...takenSchema.blobs]));
    const record = recordOf(statement);
    const closure = await store.closure(record.link);
    expect(() => [...sendableBlobs(closure.values())]).toThrow(`${record.link} is a Record, which is not sent`);
    expect([...sendableBlobs((await store.closure(statement.link)).values())]).toHaveLength(closure.size - 2);
  });
});

describe("an index over records", () => {
  it("reads the statements recorded, and through them what the store holds", async () => {
    const { store } = sides();
    const [alice, bob] = [card("Alice"), card("Bob")];
    await store.commit({ roots: [alice.link, bob.link], blobs: [alice.bytes, bob.bytes, ...cardSchema.blobs] });
    await store.commit(
      batchOf(
        [taken(bob, 1), taken(alice, 2), encodeObject(shownSchema, { card: new LinkValue(alice.link) })],
        [...takenSchema.blobs, ...shownSchema.blobs],
      ),
    );
    expect(await namesIn(store)).toEqual(["Bob", "Alice"]);
  });

  it("reads no statement that only came to the store", async () => {
    const { store } = sides();
    const [alice, mallory] = [card("Alice"), card("Mallory")];
    const sentStatement = taken(mallory, 0);
    await store.commit({
      roots: [alice.link, sentStatement.link],
      blobs: [alice.bytes, sentStatement.bytes, mallory.bytes, ...cardSchema.blobs, ...takenSchema.blobs],
    });
    expect(await namesIn(store)).toEqual([]);
    await store.commit(batchOf([taken(alice, 1)]));
    expect(await namesIn(store)).toEqual(["Alice"]);
  });

  it("reads of a later snapshot only the statements recorded since", async () => {
    const readTimes: number[] = [];
    const index = indexOverObjects(recordedStatements, takenSchema, namedSchema, ({ data }) => {
      readTimes.push(data.at);
      return [{ name: "", at: data.at }];
    });
    const { store } = sides();
    const alice = card("Alice");
    await store.commit({ roots: [alice.link], blobs: [alice.bytes, ...cardSchema.blobs] });
    await store.commit(batchOf([taken(alice, 1)], [...takenSchema.blobs]));
    await listOf(index.boundTo(await store.snapshot()));
    await store.commit(batchOf([taken(alice, 2)]));
    expect((await listOf(index.boundTo(await store.snapshot()).orderedBy("at"))).map(({ data }) => data.at)).toEqual([
      1, 2,
    ]);
    expect(readTimes).toEqual([1, 2]);
  });

  it("has as the input of a failure the statement that its rows throw on, and not its Record", async () => {
    const index = indexOverObjects(recordedStatements, takenSchema, namedSchema, () => {
      throw new Error("not read");
    });
    const { store } = sides();
    const alice = card("Alice");
    await store.commit({ roots: [alice.link], blobs: [alice.bytes, ...cardSchema.blobs] });
    await store.commit(batchOf([taken(alice, 1)], [...takenSchema.blobs]));
    expect(await failuresOf(index.boundTo(await store.snapshot()))).toEqual([
      { input: taken(alice, 1).link, error: "not read" },
    ]);
  });

  it("gives, of the snapshot of a reading, rows that link to what the reading reads", async () => {
    const takenStatements = indexOverObjects(recordedStatements, takenSchema, takenSchema, ({ data }) => [data]);
    const { store } = sides();
    const alice = card("Alice");
    await store.commit({ roots: [alice.link], blobs: [alice.bytes, ...cardSchema.blobs] });
    await store.commit(batchOf([taken(alice, 1)], [...takenSchema.blobs]));
    const reading = await readingOf(store);
    const rows = await listOf(takenStatements.boundTo(reading.snapshot).orderedBy("at"));
    const names = rows.map(async ({ data }) => (await readObject(reading, data.card.link, cardSchema)).data.name);
    expect(await Promise.all(names)).toEqual(["Alice"]);
  });
});

describe("an index over written objects", () => {
  const writtenNames = indexOverObjects(
    recordedWrittenObjects.linksAt("object"),
    cardSchema,
    namedSchema,
    ({ data }) => [{ name: data.name, at: 0 }],
  );
  const namesByName = async (store: Store, index: typeof writtenNames) =>
    (await listOf(index.boundTo(await store.snapshot()).orderedBy("name"))).map(({ data }) => data.name);

  it("reads the objects that the Written Objects among the records link to", async () => {
    const { store } = sides();
    const [alice, bob] = [card("Alice"), card("Bob")];
    await store.commit({ roots: [alice.link, bob.link], blobs: [alice.bytes, bob.bytes, ...cardSchema.blobs] });
    await store.commit(batchOf([taken(bob, 1)], [...takenSchema.blobs]));
    await store.commit(writtenObjectsOf([alice.link], 1));
    expect(await namesByName(store, writtenNames)).toEqual(["Alice"]);
  });

  it("reads nothing for a Written Object that links to a blob that is not an object, and reads the others", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const image = utf8("not an object");
    await store.commit({ roots: [alice.link, linkOf(image)], blobs: [alice.bytes, ...cardSchema.blobs, image] });
    await store.commit(writtenObjectsOf([alice.link, linkOf(image)], 1));
    expect(await namesByName(store, writtenNames)).toEqual(["Alice"]);
  });

  it("reads no object whose Written Object only came to the store", async () => {
    const { store } = sides();
    const mallory = card("Mallory");
    const { statements, blobs } = writtenObjectsOf([mallory.link], 1);
    await store.commit({ roots: statements, blobs: [mallory.bytes, ...cardSchema.blobs, ...blobs] });
    expect(await namesByName(store, writtenNames)).toEqual([]);
  });

  it("reads of a later snapshot only what was recorded since, among statements of other schemas", async () => {
    const readNames: string[] = [];
    const index = indexOverObjects(recordedWrittenObjects.linksAt("object"), cardSchema, namedSchema, ({ data }) => {
      readNames.push(data.name);
      return [{ name: data.name, at: 0 }];
    });
    const { store } = sides();
    const [alice, bob] = [card("Alice"), card("Bob")];
    await store.commit({ roots: [alice.link, bob.link], blobs: [alice.bytes, bob.bytes, ...cardSchema.blobs] });
    await store.commit(batchOf([taken(alice, 1)], [...takenSchema.blobs]));
    await store.commit(writtenObjectsOf([bob.link], 1));
    expect(await namesByName(store, index)).toEqual(["Bob"]);
    await store.commit(batchOf([taken(bob, 2)]));
    await store.commit(writtenObjectsOf([alice.link], 2));
    expect(await namesByName(store, index)).toEqual(["Alice", "Bob"]);
    expect(readNames).toEqual(["Bob", "Alice"]);
  });

  it("gives the rows of an object once that was written again, which is recorded with the time of each", async () => {
    const index = indexOverObjects(recordedWrittenObjects.linksAt("object"), cardSchema, namedSchema, ({ data }) => [
      { name: data.name, at: 0 },
    ]);
    const { store } = sides();
    const alice = card("Alice");
    await store.commit({ roots: [alice.link], blobs: [alice.bytes, ...cardSchema.blobs] });
    await store.commit(writtenObjectsOf([alice.link], 1));
    await store.commit(writtenObjectsOf([alice.link], 1));
    expect(await namesByName(store, index)).toEqual(["Alice"]);
    await store.commit(writtenObjectsOf([alice.link], 2));
    expect(await namesByName(store, index)).toEqual(["Alice"]);
    const times: number[] = [];
    for (const statement of await recordedStatementsIn(store))
      times.push((await readObjectNaming(store, statement, writtenObjectSchema))?.data.at ?? -1);
    expect(times).toEqual([1, 2]);
  });
});

describe("the Written Objects among the records", () => {
  const writtenLinksIn = async (store: Store) =>
    (await listOf(recordedWrittenObjects.boundTo(await store.snapshot()))).map(({ link }) => link);

  it("are rows with the links of the Written Objects, and none of a statement of another schema", async () => {
    const { store } = sides();
    const alice = card("Alice");
    await store.commit({ roots: [alice.link], blobs: [alice.bytes, ...cardSchema.blobs] });
    await store.commit(batchOf([taken(alice, 1)], [...takenSchema.blobs]));
    const first = writtenObjectsOf([alice.link], 1);
    const second = writtenObjectsOf([alice.link], 2);
    await store.commit(first);
    await store.commit(second);
    expect((await writtenLinksIn(store)).sort()).toEqual([...first.statements, ...second.statements].sort());
  });

  it("are none of a Written Object that only came to the store", async () => {
    const { store } = sides();
    const mallory = card("Mallory");
    const { statements, blobs } = writtenObjectsOf([mallory.link], 1);
    await store.commit({ roots: statements, blobs: [mallory.bytes, ...cardSchema.blobs, ...blobs] });
    expect(await writtenLinksIn(store)).toEqual([]);
  });

  it("link under `object` to what an index is given to read, whatever the blob is", async () => {
    const readLinks = indexOver(
      recordedWrittenObjects.linksAt("object"),
      functionGiving(shownSchema, ({ link }) => [{ card: new LinkValue(link) }]),
    );
    const { store } = sides();
    const alice = card("Alice");
    const image = utf8("not an object");
    await store.commit({ roots: [alice.link, linkOf(image)], blobs: [alice.bytes, ...cardSchema.blobs, image] });
    await store.commit(writtenObjectsOf([alice.link, linkOf(image)], 1));
    await store.commit(writtenObjectsOf([alice.link], 2));
    const links = (await listOf(readLinks.boundTo(await store.snapshot()))).map(({ data }) => data.card.link);
    expect(links.sort()).toEqual([alice.link, linkOf(image)].sort());
  });
});

describe("an index over blobs", () => {
  it("reads the statements recorded among those that came to the store", async () => {
    const index = indexOverObjects(heldObjectsOf(takenSchema), takenSchema, namedSchema, ({ data }) => [
      { name: "", at: data.at },
    ]);
    const { store } = sides();
    const alice = card("Alice");
    const sentStatement = taken(alice, 0);
    await store.commit({
      roots: [sentStatement.link],
      blobs: [sentStatement.bytes, alice.bytes, ...cardSchema.blobs, ...takenSchema.blobs],
    });
    await store.commit(batchOf([taken(alice, 1)]));
    const rows = await listOf(index.boundTo(await store.snapshot()).orderedBy("at"));
    expect(rows.map(({ data }) => data.at)).toEqual([0, 1]);
  });
});
