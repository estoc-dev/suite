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
import { recordOf, recordSchema } from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, RefusedBatch, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { sortedLinksIn, sortedRootsIn } from "../../store/test/blobs-backend.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { commitTaskBatch, sendableBlobs, type TaskBatch } from "../src/index.ts";

const noBlobs: Scope = { get: async () => undefined };

const cardSchema = schema("Card", { name: string() });
const takenSchema = schema("Taken", { card: link(), at: integer() });
const shownSchema = schema("Shown", { card: link() });
const card = (name: string) => encodeObject(cardSchema, { name });
const encodeTaken = (takenCard: Blob, timestamp: number) =>
  encodeObject(takenSchema, { card: Reference.fromBlob(takenCard), at: timestamp });
const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));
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

async function commitEach(store: Store, batches: readonly TaskBatch[]): Promise<number[]> {
  const revisions: number[] = [];
  for (const batch of batches) revisions.push(await commitTaskBatch(batch, store));
  return revisions;
}

const closureAt = async (store: Store, link: Link<unknown>) =>
  Closure.readFrom(await (await store.snapshot()).readObject(link));

async function sortedClosureLinksOf(...roots: TaggedObject[]): Promise<string[]> {
  const closures = await Promise.all(roots.map((root) => Closure.readFrom(root)));
  return [...new Set(closures.flatMap(({ blobs }) => [...blobs.keys()]))].sort();
}

describe("a store that a batch with statements is committed to", () => {
  const alice = card("Alice");
  const statement = encodeTaken(alice, 1);

  it("keeps the closure of a statement, and no other blob that the statement reads", async () => {
    const { backend, store } = sides();
    const stray = utf8("not in the closure");
    const read = new TaggedObject(statement, scopeOf(alice, cardSchema, takenSchema, schemaRoot, stray));
    await commitTaskBatch({ statements: [read] }, store);
    expect(await backend.has(alice.link)).toBe(true);
    expect(await backend.has(takenSchema.link)).toBe(true);
    expect(await backend.has(stray.link)).toBe(false);
  });

  it("keeps the Record of a statement as a root, and not the statement", async () => {
    const { backend, store } = sides();
    await commitTaskBatch({ statements: [statement] }, store);
    expect(await sortedRootsIn(backend)).toEqual([recordOf(statement).link]);
  });

  it("keeps a statement as a root as well, at the same revision, where the batch gives it among the roots", async () => {
    const { backend, store } = sides();
    expect(await commitTaskBatch({ roots: [statement], statements: [statement] }, store)).toBe(1);
    expect(await sortedRootsIn(backend)).toEqual([statement.link, recordOf(statement).link].sort());
  });

  it("holds the Record of a statement with the closure of the statement", async () => {
    const { store } = sides();
    await commitTaskBatch({ statements: [statement] }, store);
    const record = recordOf(statement);
    expect(await store.get(record.link)).toMatchObject({ bytes: record.bytes });
    expect((await store.snapshot()).revision).toBe(1);
    expect([...(await closureAt(store, record.link)).blobs.keys()]).toEqual(
      expect.arrayContaining([statement.link, alice.link, takenSchema.link, cardSchema.link, recordSchema.link]),
    );
  });

  it("holds one Record of a statement, however often it is recorded", async () => {
    const { backend, store } = sides();
    await store.commit({ roots: [alice] });
    await commitTaskBatch({ statements: [statement, statement] }, store);
    const heldRevision = await backend.revision();
    expect(await commitTaskBatch({ statements: [statement] }, store)).toBe(heldRevision);
    expect(await sortedRootsIn(backend)).toEqual([alice.link, recordOf(statement).link].sort());
  });

  it("is at the next revision where a statement is first recorded, though it holds every blob of the statement", async () => {
    const { backend, store } = sides();
    const shown = encodeObject(shownSchema, { card: Reference.fromBlob(statement) });
    const revisions = await commitEach(store, [{ roots: [shown] }, { statements: [statement] }]);
    expect(revisions).toEqual([1, 2]);
    expect(await sortedRootsIn(backend, 1)).toEqual([shown.link]);
    expect(await sortedRootsIn(backend, 2)).toEqual([shown.link, recordOf(statement).link].sort());
    expect(await sortedLinksIn(backend, 1)).toEqual(await sortedClosureLinksOf(shown));
    expect(await sortedLinksIn(backend, 2)).toEqual(await sortedClosureLinksOf(shown, recordOf(statement)));
  });

  it("records a statement at one revision and keeps it as a root at a later one", async () => {
    const { backend, store } = sides();
    const revisions = await commitEach(store, [{ statements: [statement] }, { roots: [statement] }]);
    expect(revisions).toEqual([1, 2]);
    expect(await sortedRootsIn(backend, 1)).toEqual([recordOf(statement).link]);
    expect(await sortedRootsIn(backend, 2)).toEqual([statement.link, recordOf(statement).link].sort());
  });

  it("holds the Record of a statement from the revision it is first recorded at, however early it held the statement", async () => {
    const { store } = sides();
    const bob = card("Bob");
    await store.commit({ roots: [alice, bob] });
    const revisionOfBob = await commitTaskBatch({ statements: [bob] }, store);
    const revisionOfAlice = await commitTaskBatch({ statements: [alice] }, store);
    expect(await commitTaskBatch({ statements: [bob] }, store)).toBe(revisionOfAlice);
    const atBob = await store.snapshotAt(revisionOfBob);
    expect(await atBob.get(recordOf(bob).link)).toBeDefined();
    expect(await atBob.get(recordOf(alice).link)).toBeUndefined();
    expect(await (await store.snapshotAt(revisionOfAlice)).get(recordOf(alice).link)).toBeDefined();
  });

  it("records a statement it held before", async () => {
    const { backend, store } = sides();
    await store.commit({ roots: [statement] });
    expect(await backend.has(recordOf(statement).link)).toBe(false);
    await commitTaskBatch({ statements: [await (await store.snapshot()).readObject(statement.link)] }, store);
    expect(await backend.has(recordOf(statement).link)).toBe(true);
  });

  it("records the Record schema as any statement", async () => {
    const { backend, store } = sides();
    await commitTaskBatch({ statements: [recordSchema] }, store);
    expect(await backend.has(recordOf(recordSchema).link)).toBe(true);
  });

  it("keeps none of a statement that links to a blob that neither it reads nor the store holds", async () => {
    const { backend, store } = sides();
    const unread = new TaggedObject(statement, scopeOf(takenSchema, schemaRoot));
    await expect(commitTaskBatch({ statements: [unread] }, store)).rejects.toThrow(
      `${statement.link} links to ${alice.link}, which it does not read and the store does not hold`,
    );
    expect(await backend.has(recordOf(statement).link)).toBe(false);
  });
});

describe("a store that a batch with roots and statements is committed to", () => {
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
    await commitTaskBatch({ roots: [alice], statements: [statement] }, store);
    expect(puts).toBe(1);
    expect(await store.get(alice.link)).toMatchObject({ bytes: alice.bytes });
    expect(await backend.has(recordOf(statement).link)).toBe(true);
  });

  it("keeps none of the roots where a statement links to a blob that neither it reads nor the store holds", async () => {
    const { backend, store } = sides();
    const unread = new TaggedObject(statement, scopeOf(takenSchema, schemaRoot));
    await expect(commitTaskBatch({ roots: [alice], statements: [unread] }, store)).rejects.toThrow(RefusedBatch);
    expect(await backend.revision()).toBe(0);
  });
});

describe("a store that a batch reaching a Record is committed to", () => {
  const alice = card("Alice");
  const statement = encodeTaken(alice, 1);
  const record = recordOf(statement);

  it("keeps none of a batch whose root is a Record that it lacks and the batch does not record the statement of", async () => {
    const { backend, store } = sides();
    const refusal = commitTaskBatch({ roots: [alice, record] }, store);
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${record.link} is a Record, which a batch does not give`);
    expect(await backend.revision()).toBe(0);
  });

  it("keeps none of a batch whose root reads a Record that it lacks and the batch does not record the statement of", async () => {
    const { backend, store } = sides();
    const shown = encodeObject(shownSchema, { card: Reference.fromBlob(record) });
    const refusal = commitTaskBatch({ roots: [statement, shown] }, store);
    await expect(refusal).rejects.toThrow(RefusedBatch);
    await expect(refusal).rejects.toThrow(`${record.link} is a Record, which a batch does not give`);
    expect(await backend.revision()).toBe(0);
  });

  it("keeps none of a batch whose statement reads a Record that it lacks and the batch does not record the statement of", async () => {
    const { backend, store } = sides();
    const shown = encodeObject(shownSchema, { card: Reference.fromBlob(record) });
    const refusal = commitTaskBatch({ statements: [shown] }, store);
    await expect(refusal).rejects.toThrow(`${record.link} is a Record, which a batch does not give`);
    expect(await backend.revision()).toBe(0);
  });

  it("keeps a root that reads the Record of a statement of the batch, and makes a root of each at the one revision", async () => {
    const { backend, store } = sides();
    const shown = encodeObject(shownSchema, { card: Reference.fromBlob(record) });
    const revision = await commitTaskBatch({ roots: [shown], statements: [statement] }, store);
    expect(await sortedRootsIn(backend, revision - 1)).toEqual([]);
    expect(await sortedRootsIn(backend, revision)).toEqual([shown.link, record.link].sort());
  });

  it("records a statement that reads the Record of another statement of the batch", async () => {
    const { backend, store } = sides();
    const shown = encodeObject(shownSchema, { card: Reference.fromBlob(record) });
    await commitTaskBatch({ statements: [statement, shown] }, store);
    expect(await sortedRootsIn(backend)).toEqual([record.link, recordOf(shown).link].sort());
  });

  it("keeps none of a root that links to a Record which neither it reads nor the store holds", async () => {
    const { store } = sides();
    const shown = shownReading(record.link);
    await expect(commitTaskBatch({ roots: [shown] }, store)).rejects.toThrow(
      `${shown.link} links to ${record.link}, which it does not read and the store does not hold`,
    );
  });

  it("keeps a root that links to a Record it holds, and records a statement that does", async () => {
    const { backend, store } = sides();
    const shown = shownReading(record.link);
    await commitTaskBatch({ statements: [statement] }, store);
    await commitTaskBatch({ roots: [shown] }, store);
    expect(await store.get(shown.link)).toMatchObject({ bytes: shown.bytes });
    await commitTaskBatch({ statements: [shown] }, store);
    expect(await sortedRootsIn(backend)).toEqual([shown.link, record.link, recordOf(shown).link].sort());
  });
});

describe("a store that records a statement", () => {
  const alice = card("Alice");
  const statement = encodeTaken(alice, 1);

  it("gives the closure of the statement, and of what links to it, as of any blob", async () => {
    const { store } = sides();
    await store.commit({ roots: [alice] });
    await commitTaskBatch({ statements: [statement] }, store);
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
    await commitTaskBatch({ statements: [statement] }, store);
    const record = recordOf(statement);
    const { blobs } = await closureAt(store, record.link);
    expect(() => [...sendableBlobs(blobs.values())]).toThrow(`${record.link} is a Record, which is not sent`);
    expect([...sendableBlobs((await closureAt(store, statement.link)).blobs.values())]).toHaveLength(blobs.size - 2);
  });
});
