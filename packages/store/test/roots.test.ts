import {
  type Blob,
  decodeBlob,
  ExtendedScope,
  encodeObject,
  Reference,
  type Scope,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { BlobsBackend, RefusedBatch, Store } from "../src/index.ts";
import { sortedRootsIn } from "./blobs-backend.ts";
import { memoryDatabase } from "./databases.ts";

const noBlobs: Scope = { get: async () => undefined };

const cardSchema = schema("Card", { name: string() });
const takenSchema = schema("Taken", { card: link(), at: integer() });
const card = (name: string) => encodeObject(cardSchema, { name });
const encodeTaken = (takenCard: Blob, timestamp: number) =>
  encodeObject(takenSchema, { card: Reference.fromBlob(takenCard), at: timestamp });
const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));
const scopeOf = (...blobs: Blob[]) => new ExtendedScope(noBlobs, blobs);

function sides() {
  const backend = new BlobsBackend(memoryDatabase());
  return { backend, store: new Store(backend) };
}

describe("a store given a batch", () => {
  const alice = card("Alice");
  const taken = encodeTaken(alice, 1);

  it("keeps the closure of a root, and no other blob that the root reads", async () => {
    const { backend, store } = sides();
    const stray = utf8("not in the closure");
    const read = new TaggedObject(taken, scopeOf(alice, cardSchema, takenSchema, schemaRoot, stray));
    await store.commit({ roots: [read] });
    expect(await backend.has(alice.link)).toBe(true);
    expect(await backend.has(takenSchema.link)).toBe(true);
    expect(await backend.has(stray.link)).toBe(false);
  });

  it("keeps each root as a root, and none of what a root links to", async () => {
    const { backend, store } = sides();
    const bob = card("Bob");
    await store.commit({ roots: [taken, bob] });
    expect(await sortedRootsIn(backend)).toEqual([taken.link, bob.link].sort());
  });

  it("stays at its revision given the roots it keeps", async () => {
    const { backend, store } = sides();
    const revision = await store.commit({ roots: [taken, taken] });
    expect(await store.commit({ roots: [taken] })).toBe(revision);
    expect(await sortedRootsIn(backend)).toEqual([taken.link]);
  });

  it("keeps as a root, at the next revision, an object that it held under another root", async () => {
    const { backend, store } = sides();
    const revisionOfTaken = await store.commit({ roots: [taken] });
    const revisionOfAlice = await store.commit({ roots: [await (await store.snapshot()).readObject(alice.link)] });
    expect(revisionOfAlice).toBe(revisionOfTaken + 1);
    expect(await sortedRootsIn(backend, revisionOfTaken)).toEqual([taken.link]);
    expect(await sortedRootsIn(backend, revisionOfAlice)).toEqual([taken.link, alice.link].sort());
    expect(await backend.hasAtRevision(revisionOfTaken, alice.link)).toBe(true);
  });

  it("refuses a root that links to a blob that neither it reads nor the store holds, and keeps no root", async () => {
    const { backend, store } = sides();
    const unread = new TaggedObject(taken, scopeOf(takenSchema, schemaRoot));
    await expect(store.commit({ roots: [card("Bob"), unread] })).rejects.toThrow(RefusedBatch);
    expect(await backend.revision()).toBe(0);
    expect(await sortedRootsIn(backend)).toEqual([]);
  });

  it("keeps the roots and the blobs of a batch in one put", async () => {
    let puts = 0;
    const backend = new (class extends BlobsBackend {
      override put(...given: Parameters<BlobsBackend["put"]>): Promise<number> {
        puts += 1;
        return super.put(...given);
      }
    })(memoryDatabase());
    await new Store(backend).commit({ roots: [card("Bob"), taken] });
    expect(puts).toBe(1);
    expect(await backend.has(alice.link)).toBe(true);
    expect(await sortedRootsIn(backend)).toEqual([card("Bob").link, taken.link].sort());
  });
});
