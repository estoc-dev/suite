import { blobsOf, type EncodedObject, encodeObject, type Link, readObjectFitting } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  type Backend,
  collectionOf,
  heldBlobs,
  type Index,
  indexOver,
  MemoryBackend,
  Store,
  type UniformCollection,
} from "../src/index.ts";
import { failuresOf } from "./objects.ts";

const note = schema("Note", { text: string() });
const worded = schema("Worded", { word: string() });
type Worded = { readonly word: string };

const noteOf = (text: string) => encodeObject(note, { text });
const [first, second, wordless] = [noteOf("a"), noteOf("b c"), noteOf("")];

/** The words of each note, by a function that fails on a note with none and lists in `givenLinks` what it is given. */
function wordsNoting(givenLinks: Link<unknown>[]): Index<Worded> {
  return indexOver(heldBlobs, worded, async function* ({ link }, reader) {
    givenLinks.push(link);
    const object = await readObjectFitting(reader, link, note);
    if (object === undefined) return;
    if (object.data.text === "") throw new Error("no words");
    for (const word of object.data.text.split(" ")) yield { word };
  });
}

async function wordsOf(rows: UniformCollection<Worded>): Promise<string[]> {
  const words: string[] = [];
  for await (const { data } of rows.orderedBy("word")) words.push(data.word);
  return words;
}

async function keepIn(store: Store, ...objects: readonly EncodedObject[]): Promise<void> {
  await store.write({
    roots: objects.map(({ link }) => link),
    blobs: [...objects.map(({ bytes }) => bytes), ...note.blobs],
  });
}

const newStore = (backend: Backend = new MemoryBackend()) => new Store(backend);

describe("what an index gave of a blob", () => {
  it("is kept for a snapshot taken before the one it was read of, where it gave no row as where it gave some", async () => {
    const store = newStore();
    await keepIn(store, first);
    const earlier = await store.snapshot();
    await keepIn(store, second);
    const givenLinks: Link<unknown>[] = [];
    const words = wordsNoting(givenLinks);
    expect(await wordsOf(words.boundTo(await store.snapshot()))).toEqual(["a", "b", "c"]);
    expect(givenLinks).toContain(note.link);
    givenLinks.length = 0;
    expect(await wordsOf(words.boundTo(earlier))).toEqual(["a"]);
    expect(givenLinks).toEqual([]);
  });

  it("is kept for a snapshot taken before the one it was read of, where it failed", async () => {
    const store = newStore();
    await keepIn(store, wordless);
    const earlier = await store.snapshot();
    await keepIn(store, first);
    const givenLinks: Link<unknown>[] = [];
    const words = wordsNoting(givenLinks);
    await wordsOf(words.boundTo(await store.snapshot()));
    givenLinks.length = 0;
    expect(await failuresOf(words.boundTo(earlier))).toEqual([{ input: wordless.link, error: "no words" }]);
    expect(givenLinks).toEqual([]);
  });

  it("is kept for a collection object that lists the blob, and what it gave there for a snapshot", async () => {
    const store = newStore();
    await keepIn(store, first, second);
    const collection = collectionOf([first.link]);
    await store.write({ roots: [collection.link], blobs: blobsOf(collection) });
    const givenLinks: Link<unknown>[] = [];
    const words = wordsNoting(givenLinks);
    expect(await wordsOf(words.boundTo(await store.heldCollection(collection.link)))).toEqual(["a"]);
    expect(givenLinks).toEqual([first.link]);
    expect(await wordsOf(words.boundTo(await store.snapshot()))).toEqual(["a", "b", "c"]);
    expect(givenLinks.filter((link) => link === first.link)).toHaveLength(1);
    givenLinks.length = 0;
    const both = collectionOf([first.link, second.link].sort());
    await store.write({ roots: [both.link], blobs: blobsOf(both) });
    expect(await wordsOf(words.boundTo(await store.heldCollection(both.link)))).toEqual(["a", "b", "c"]);
    expect(givenLinks).toEqual([]);
  });

  it("is kept for a union that the index is in", async () => {
    const store = newStore();
    await keepIn(store, first);
    const givenLinks: Link<unknown>[] = [];
    const words = wordsNoting(givenLinks);
    const snapshot = await store.snapshot();
    await wordsOf(words.boundTo(snapshot));
    givenLinks.length = 0;
    const shouted = indexOver(heldBlobs, worded, async function* ({ link }, reader) {
      const object = await readObjectFitting(reader, link, note);
      if (object !== undefined) yield { word: object.data.text.toUpperCase() };
    });
    expect(await wordsOf(words.union(shouted).boundTo(snapshot))).toEqual(["A", "a"]);
    expect(givenLinks).toEqual([]);
  });

  it("is kept of a reading in which the store then fails to give another blob", async () => {
    const backend = new MemoryBackend();
    const diskError = new Error("the disk is gone");
    let isGone = false;
    const store = newStore({
      get: (link) => (isGone && link === second.link ? Promise.reject(diskError) : backend.get(link)),
      has: (link) => backend.has(link),
      put: (blobs) => backend.put(blobs),
      blobs: (start) => backend.blobs(start),
    });
    await keepIn(store, first);
    await keepIn(store, second);
    const givenLinks: Link<unknown>[] = [];
    const words = wordsNoting(givenLinks);
    isGone = true;
    await expect(wordsOf(words.boundTo(await store.snapshot()))).rejects.toBe(diskError);
    expect(givenLinks).toContain(first.link);
    isGone = false;
    givenLinks.length = 0;
    expect(await wordsOf(words.boundTo(await store.snapshot()))).toEqual(["a", "b", "c"]);
    expect(givenLinks).toEqual([second.link]);
  });
});
