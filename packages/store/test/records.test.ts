import {
  BareLink,
  type Blob,
  Closure,
  DecodedObject,
  decodeBlob,
  ExtendedScope,
  encodeObject,
  type Link,
  ObjectValue,
  objectFormat,
  Reference,
  type SchemaObject,
  type Scope,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { BlobsBackend, RefusedBatch, recordSchema, Store, sendableBlobs } from "../src/index.ts";
import { sortedRootsIn } from "./blobs-backend.ts";
import { memoryDatabase } from "./databases.ts";

const noBlobs: Scope = { get: async () => undefined };

const cardSchema = schema("Card", { name: string() });
const takenSchema = schema("Taken", { card: link(), at: integer() });
const shownSchema = schema("Shown", { card: link() });
const card = (name: string) => encodeObject(cardSchema, { name });
const encodeTaken = (takenCard: Blob, timestamp: number) =>
  encodeObject(takenSchema, { card: Reference.fromBlob(takenCard), at: timestamp });
const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));
const recordOf = (statement: TaggedObject) => encodeObject(recordSchema, { object: Reference.fromBlob(statement) });
const scopeOf = (...blobs: Blob[]) => new ExtendedScope(noBlobs, blobs);
/** why: written of links alone and read of the blobs given, so that an object links to what it does not read. */
const objectReading = (objectSchema: SchemaObject, data: ValueMap, ...blobs: Blob[]) =>
  new TaggedObject(new DecodedObject(objectFormat.encode(new ObjectValue(objectSchema.link, data))), scopeOf(...blobs));
const shownReading = (shownCard: Link<unknown>, ...blobs: Blob[]) =>
  objectReading(shownSchema, { card: new BareLink(shownCard) }, shownSchema, schemaRoot, ...blobs);

function sides() {
  const backend = new BlobsBackend(memoryDatabase());
  return { backend, store: new Store(backend) };
}

const closureAt = async (store: Store, link: Link<unknown>) =>
  Closure.readFrom(await (await store.snapshot()).readObject(link));

describe("a store given a batch with statements", () => {
  const alice = card("Alice");
  const statement = encodeTaken(alice, 1);

  it("keeps the closure of a statement, and no other blob that the statement reads", async () => {
    const { backend, store } = sides();
    const stray = utf8("not in the closure");
    const read = new TaggedObject(statement, scopeOf(alice, cardSchema, takenSchema, schemaRoot, stray));
    await store.commit({ statements: [read] });
    expect(await backend.has(alice.link)).toBe(true);
    expect(await backend.has(takenSchema.link)).toBe(true);
    expect(await backend.has(stray.link)).toBe(false);
  });

  it("writes the Record of a statement with the closure of the statement", async () => {
    const { store } = sides();
    await store.commit({ statements: [statement] });
    const record = recordOf(statement);
    expect(await store.get(record.link)).toMatchObject({ bytes: record.bytes });
    expect((await store.snapshot()).revision).toBe(1);
    expect([...(await closureAt(store, record.link)).blobs.keys()]).toEqual(
      expect.arrayContaining([statement.link, alice.link, takenSchema.link, cardSchema.link, recordSchema.link]),
    );
  });

  it("writes one Record of a statement, however often it is recorded", async () => {
    const { backend, store } = sides();
    await store.commit({ roots: [alice] });
    await store.commit({ statements: [statement, statement] });
    const heldRevision = await backend.revision();
    await store.commit({ statements: [statement] });
    expect(await backend.revision()).toBe(heldRevision);
    expect(await backend.has(recordOf(statement).link)).toBe(true);
  });

  it("writes the Record of a statement at the revision it is first recorded at, however early it held the statement", async () => {
    const { store } = sides();
    const bob = card("Bob");
    await store.commit({ roots: [alice, bob] });
    const revisionOfBob = await store.commit({ statements: [bob] });
    const revisionOfAlice = await store.commit({ statements: [alice] });
    expect(await store.commit({ statements: [bob] })).toBe(revisionOfAlice);
    const atBob = await store.snapshotAt(revisionOfBob);
    expect(await atBob.get(recordOf(bob).link)).toBeDefined();
    expect(await atBob.get(recordOf(alice).link)).toBeUndefined();
    expect(await (await store.snapshotAt(revisionOfAlice)).get(recordOf(alice).link)).toBeDefined();
  });

  it("records a statement it held before", async () => {
    const { backend, store } = sides();
    await store.commit({ roots: [statement] });
    expect(await backend.has(recordOf(statement).link)).toBe(false);
    await store.commit({ statements: [await (await store.snapshot()).readObject(statement.link)] });
    expect(await backend.has(recordOf(statement).link)).toBe(true);
  });

  it("records the Record schema as any statement", async () => {
    const { backend, store } = sides();
    await store.commit({ statements: [recordSchema] });
    expect(await backend.has(recordOf(recordSchema).link)).toBe(true);
  });

  it("refuses a statement that links to a blob that neither it reads nor the store holds, and writes no Record", async () => {
    const { backend, store } = sides();
    const unread = new TaggedObject(statement, scopeOf(takenSchema, schemaRoot));
    await expect(store.commit({ statements: [unread] })).rejects.toThrow(
      `${statement.link} links to ${alice.link}, which it does not read and the store does not hold`,
    );
    expect(await backend.has(recordOf(statement).link)).toBe(false);
  });

  it("records it together with an object that reads the Record of it, and makes a root of each at the one revision", async () => {
    const { backend, store } = sides();
    const shown = encodeObject(shownSchema, { card: Reference.fromBlob(recordOf(statement)) });
    const revision = await store.commit({ roots: [shown], statements: [statement] });
    for (const { link } of [shown, recordOf(statement)]) expect(await backend.has(link)).toBe(true);
    expect(await sortedRootsIn(backend, revision - 1)).toEqual([]);
    expect(await sortedRootsIn(backend, revision)).toEqual([shown.link, recordOf(statement).link].sort());
  });

  it("refuses an object that reads a Record of what the batch does not record, and keeps none of the batch", async () => {
    const { backend, store } = sides();
    const record = recordOf(statement);
    const shown = encodeObject(shownSchema, { card: Reference.fromBlob(record) });
    const refusal = store.commit({ roots: [statement, shown] });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${record.link} is a Record, which a batch does not give`);
    expect(await backend.revision()).toBe(0);
  });

  it("refuses as a root a Record that it lacks and the batch does not write, and keeps none of the batch", async () => {
    const { backend, store } = sides();
    const record = recordOf(statement);
    const refusal = store.commit({ roots: [alice, record] });
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${record.link} is a Record, which a batch does not give`);
    expect(await backend.revision()).toBe(0);
  });
});

describe("a store given a batch that links to what it writes with a Record", () => {
  const statement = encodeTaken(card("Alice"), 1);

  it("takes an object that links to the Record schema and does not read it", async () => {
    const { store } = sides();
    const shown = shownReading(recordSchema.link);
    await store.commit({ roots: [shown], statements: [statement] });
    expect(await store.get(shown.link)).toMatchObject({ bytes: shown.bytes });
    expect(await store.get(recordSchema.link)).toMatchObject({ bytes: recordSchema.bytes });
  });

  it("takes a statement that reads its schemas and not the schema root", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const read = new TaggedObject(statement, scopeOf(alice, cardSchema, takenSchema));
    await store.commit({ statements: [read] });
    expect([...(await closureAt(store, statement.link)).blobs.keys()]).toEqual(
      expect.arrayContaining([alice.link, cardSchema.link, takenSchema.link, schemaRoot.link]),
    );
  });
});

describe("the blobs that a snapshot does not hold of the closure of an object", () => {
  it("are refused where a Record is among them", async () => {
    const { store } = sides();
    const alice = card("Alice");
    const statement = encodeTaken(alice, 1);
    const record = recordOf(statement);
    const given = shownReading(record.link, ...(await Closure.readFrom(record)).blobs.values());
    await expect((await store.snapshot()).readUnheldBlobs(given)).rejects.toThrow(
      `${record.link} is a Record, which a batch does not give`,
    );
  });
});

describe("a store given a batch with roots and statements", () => {
  const [alice, bob] = [card("Alice"), card("Bob")];
  const statement = encodeTaken(bob, 1);

  it("keeps the roots and records the statements in one put", async () => {
    let puts = 0;
    const backend = new (class extends BlobsBackend {
      override put(...given: Parameters<BlobsBackend["put"]>): Promise<number> {
        puts += 1;
        return super.put(...given);
      }
    })(memoryDatabase());
    const store = new Store(backend);
    await store.commit({ roots: [alice], statements: [statement] });
    expect(puts).toBe(1);
    expect(await store.get(alice.link)).toMatchObject({ bytes: alice.bytes });
    expect(await backend.has(recordOf(statement).link)).toBe(true);
  });

  it("keeps none of the roots where it refuses a statement", async () => {
    const { backend, store } = sides();
    const unread = new TaggedObject(statement, scopeOf(takenSchema, schemaRoot));
    await expect(store.commit({ roots: [alice], statements: [unread] })).rejects.toThrow(RefusedBatch);
    expect(await backend.revision()).toBe(0);
  });
});

describe("a store given a batch that links to a Record", () => {
  const alice = card("Alice");
  const statement = encodeTaken(alice, 1);
  const record = recordOf(statement);

  it("refuses to write it before it holds the Record, for a blob it does not hold", async () => {
    const { store } = sides();
    const shown = shownReading(record.link);
    await expect(store.commit({ roots: [shown] })).rejects.toThrow(
      `${shown.link} links to ${record.link}, which it does not read and the store does not hold`,
    );
  });

  it("writes it once it holds the Record", async () => {
    const { store } = sides();
    const shown = shownReading(record.link);
    await store.commit({ statements: [statement] });
    await store.commit({ roots: [shown] });
    expect(await store.get(shown.link)).toMatchObject({ bytes: shown.bytes });
  });

  it("records a statement together with one that links to its Record", async () => {
    const { backend, store } = sides();
    const shown = shownReading(record.link);
    await store.commit({ statements: [statement, shown] });
    for (const { link } of [record, shown, recordOf(shown)]) expect(await backend.has(link)).toBe(true);
  });

  it("records a statement that links to a Record it holds", async () => {
    const { backend, store } = sides();
    const shown = shownReading(record.link);
    await store.commit({ statements: [statement] });
    await store.commit({ statements: [shown] });
    expect(await backend.has(recordOf(shown).link)).toBe(true);
  });
});

describe("a store that records a statement", () => {
  const alice = card("Alice");
  const statement = encodeTaken(alice, 1);

  it("gives the closure of the statement, and of what links to it, as of any blob", async () => {
    const { store } = sides();
    await store.commit({ roots: [alice] });
    await store.commit({ statements: [statement] });
    const shown = encodeObject(shownSchema, { card: Reference.fromBlob(statement) });
    await store.commit({ roots: [shown] });
    expect([...(await closureAt(store, statement.link)).blobs.keys()]).toEqual(
      expect.arrayContaining([statement.link, alice.link]),
    );
    expect([...(await closureAt(store, shown.link)).blobs.keys()]).toEqual(
      expect.arrayContaining([shown.link, statement.link]),
    );
  });

  it("gives its Record among the blobs of the closure of the Record, which are not sent", async () => {
    const { store } = sides();
    await store.commit({ statements: [statement] });
    const record = recordOf(statement);
    const { blobs } = await closureAt(store, record.link);
    expect(() => [...sendableBlobs(blobs.values())]).toThrow(`${record.link} is a Record, which is not sent`);
    expect([...sendableBlobs((await closureAt(store, statement.link)).blobs.values())]).toHaveLength(blobs.size - 2);
  });
});
