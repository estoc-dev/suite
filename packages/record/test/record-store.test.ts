import { type Blob, DecodedObject, decodeBlob, encodeObject, Reference } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend, RefusedBatch, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { sortedRootsIn } from "../../store/test/blobs-backend.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { isRecord, RecordStore, recordOf, recordSchema } from "../src/index.ts";

const cardSchema = schema("Card", { name: string() });
const shownSchema = schema("Shown", { card: link() });
const card = (name: string) => encodeObject(cardSchema, { name });
const shown = (shownCard: Blob) => encodeObject(shownSchema, { card: Reference.fromBlob(shownCard) });

function sides() {
  const backend = new BlobsBackend(memoryDatabase());
  const wrappedStore = new Store(backend);
  return { backend, wrappedStore, store: new RecordStore(wrappedStore) };
}

describe("isRecord", () => {
  it("holds of an object of the Record schema, and of no other blob", () => {
    const alice = card("Alice");
    expect(isRecord(recordOf(alice))).toBe(true);
    expect(isRecord(new DecodedObject(recordOf(alice).bytes))).toBe(true);
    expect([alice, recordSchema, decodeBlob(new TextEncoder().encode("a blob"))].map(isRecord)).toEqual([
      false,
      false,
      false,
    ]);
  });
});

describe("a RecordStore", () => {
  const alice = card("Alice");
  const record = recordOf(alice);
  const refusal = `${record.link} is a Record, which is given only as a root`;

  it("keeps a Record that a batch gives as a root, with the statement it links to", async () => {
    const { backend, store } = sides();
    expect(await store.commit({ roots: [record] })).toBe(1);
    expect(await sortedRootsIn(backend)).toEqual([record.link]);
    expect(await store.get(alice.link)).toMatchObject({ bytes: alice.bytes });
  });

  it("keeps none of a batch whose root reads a Record that the store lacks", async () => {
    const { backend, store } = sides();
    const commit = store.commit({ roots: [alice, shown(record)] });
    await expect(commit).rejects.toThrow(RefusedBatch);
    await expect(commit).rejects.toThrow(refusal);
    expect(await backend.revision()).toBe(0);
  });

  it("keeps none of a batch whose root reads a Record that the store lacks, though the batch gives the Record as a root", async () => {
    const { backend, store } = sides();
    await expect(store.commit({ roots: [record, shown(record)] })).rejects.toThrow(refusal);
    expect(await backend.revision()).toBe(0);
  });

  it("keeps none of a Record whose statement reads a Record that the store lacks", async () => {
    const { backend, store } = sides();
    await expect(store.commit({ roots: [recordOf(shown(record))] })).rejects.toThrow(refusal);
    expect(await backend.revision()).toBe(0);
  });

  it("keeps a root that reads a Record which the store holds", async () => {
    const { backend, store } = sides();
    await store.commit({ roots: [record] });
    await store.commit({ roots: [shown(record)] });
    expect(await sortedRootsIn(backend)).toEqual([record.link, shown(record).link].sort());
  });

  it("gives the blobs of the store it wraps, and the revisions of that store", async () => {
    const { wrappedStore, store } = sides();
    await wrappedStore.commit({ roots: [alice] });
    expect(await store.get(alice.link)).toMatchObject({ bytes: alice.bytes });
    expect((await store.snapshot()).revision).toBe(1);
    expect(await (await store.snapshotAt(0)).get(alice.link)).toBeUndefined();
    expect(store.connection).toBe(wrappedStore.connection);
  });
});

describe("a snapshot of a RecordStore", () => {
  const alice = card("Alice");
  const record = recordOf(alice);

  it("is of the RecordStore, and not of the store that it wraps", async () => {
    const { wrappedStore, store } = sides();
    const snapshot = await store.snapshot();
    expect(snapshot.isOf(store)).toBe(true);
    expect(snapshot.isOf(wrappedStore)).toBe(false);
  });

  it("reads the blobs that the store held at its revision", async () => {
    const { store } = sides();
    await store.commit({ roots: [alice] });
    const snapshot = await store.snapshot();
    await store.commit({ roots: [card("Bob")] });
    expect((await snapshot.readObject(alice.link)).link).toBe(alice.link);
    expect((await snapshot.readBlob(cardSchema.link)).link).toBe(cardSchema.link);
    expect(await snapshot.get(card("Bob").link)).toBeUndefined();
  });

  it("reads the unheld blobs of a Record, and refuses those of a root that reads a Record which it lacks", async () => {
    const { store } = sides();
    const snapshot = await store.snapshot();
    expect((await snapshot.readUnheldBlobs(record)).map((blob) => blob.link)).toEqual(
      expect.arrayContaining([record.link, alice.link]),
    );
    await expect(snapshot.readUnheldBlobs(shown(record))).rejects.toThrow(
      `${record.link} is a Record, which is given only as a root`,
    );
  });

  it("reads the unheld blobs of a root that reads a Record which it holds", async () => {
    const { store } = sides();
    await store.commit({ roots: [record] });
    const blobs = await (await store.snapshot()).readUnheldBlobs(shown(record));
    expect(blobs.map((blob) => blob.link)).toEqual(expect.arrayContaining([shown(record).link, shownSchema.link]));
  });
});
