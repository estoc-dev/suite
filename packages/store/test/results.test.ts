import { type EncodedObject, encodeObject, type Link, LinkValue, type ValueMap } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  type Collection,
  failureSchema,
  heldBlobs,
  MemoryBackend,
  type Scannable,
  Store,
  successSchema,
  type UniformCollection,
} from "../src/index.ts";
import { failuresOf, indexOverObjects, indexOverRows } from "./objects.ts";

const note = schema("Note", { text: string() });
const word = schema("Word", { word: string() });

const wordsOver = (collection: Collection) =>
  indexOverObjects(collection, note, word, function* ({ data: { text } }) {
    for (const each of text.split(" ").filter((part) => part !== "")) {
      if (each.startsWith("!")) throw new Error(`${each} is not read`);
      yield { word: each };
    }
  });
const words = wordsOver(heldBlobs);

const noteOf = (text: string) => encodeObject(note, { text });
const wordOf = (text: string) => encodeObject(word, { word: text });
const [greeting, blank, unread] = [noteOf("hello world"), noteOf(""), noteOf("almost !unread")];

async function storeHolding(...notes: readonly EncodedObject[]): Promise<Store> {
  const store = new Store(new MemoryBackend());
  await store.write({
    roots: notes.map(({ link }) => link),
    blobs: [...notes.map(({ bytes }) => bytes), ...note.blobs],
  });
  return store;
}

async function linksOf(rows: AsyncIterable<EncodedObject>): Promise<Link<unknown>[]> {
  const links: Link<unknown>[] = [];
  for await (const { link } of rows) links.push(link);
  return links.sort();
}

async function successesOf<F extends ValueMap>(scannable: Scannable, collection: UniformCollection<F>) {
  const successes: (readonly [input: Link<unknown>, output: Link<unknown>])[] = [];
  for await (const { data } of await scannable.scan(collection.results.rowsOf(successSchema)))
    successes.push([data.input.link, data.output.link]);
  return successes.sort();
}

describe("the results of a uniform collection", () => {
  it("are a success of each row that a part gave of a member, which holds the member and the row", async () => {
    const store = await storeHolding(greeting);
    expect(await successesOf(store, words)).toEqual(
      [
        [greeting.link, wordOf("hello").link],
        [greeting.link, wordOf("world").link],
      ].sort(),
    );
    expect(await failuresOf(store, words)).toEqual([]);
  });

  it("link, in their successes, to the rows of the collection and to no other", async () => {
    const store = await storeHolding(greeting, blank, unread);
    const outputs = (await successesOf(store, words)).map(([, output]) => output);
    expect(outputs.sort()).toEqual(await linksOf(await store.scan(words)));
  });

  it("are none of a member that a part gave no row of", async () => {
    const store = await storeHolding(blank);
    expect(await linksOf(await store.scan(words.results.rowsOf(successSchema)))).toEqual([]);
    expect(await linksOf(await store.scan(words.results.rowsOf(failureSchema)))).toEqual([]);
  });

  it("are one failure, and no success, of a member that a part threw on after it gave rows", async () => {
    const store = await storeHolding(unread);
    expect(await successesOf(store, words)).toEqual([]);
    expect(await failuresOf(store, words)).toEqual([{ input: unread.link, error: "!unread is not read" }]);
  });

  it("hold, of a part that threw a message with a lone surrogate in it, a failure with U+FFFD in its place, and the other rows are given", async () => {
    const whole = indexOverObjects(heldBlobs, note, word, ({ data: { text } }) => {
      if (text === "") throw new Error("\ud83c is half a character");
      return [{ word: text }];
    });
    const hello = noteOf("hello");
    const store = await storeHolding(hello, blank);
    expect(await linksOf(await store.scan(whole))).toEqual([wordOf("hello").link]);
    expect(await failuresOf(store, whole)).toEqual([{ input: blank.link, error: "\ufffd is half a character" }]);
  });

  it("are one collection each time they are asked for", () => {
    expect(words.results).toBe(words.results);
    expect(wordsOver(heldBlobs).results).not.toBe(words.results);
  });

  it("hold on a later scan those of what was written since", async () => {
    const store = await storeHolding(unread);
    expect(await failuresOf(store, words)).toHaveLength(1);
    const later = noteOf("!later");
    await store.write({ roots: [later.link], blobs: [later.bytes] });
    expect((await failuresOf(store, words)).map(({ input }) => input).sort()).toEqual([unread.link, later.link].sort());
  });

  it("are selected by what a field holds, as the rows of any schema are", async () => {
    const store = await storeHolding(unread, noteOf("!other"));
    const ofUnread = words.results.rowsOf(failureSchema).rowsWhere("input", new LinkValue(unread.link));
    const errors: string[] = [];
    for await (const { data } of await store.scan(ofUnread)) errors.push(data.error);
    expect(errors).toEqual(["!unread is not read"]);
  });

  it("are, of a union, the results of each collection in it, with one success where two gave the same row of a member", async () => {
    const shouted = indexOverObjects(heldBlobs, note, word, ({ data: { text } }) =>
      text.split(" ").map((each) => ({ word: each === "hello" ? each : each.toUpperCase() })),
    );
    const store = await storeHolding(greeting, unread);
    const ofUnion = await linksOf(await store.scan(words.union(shouted).results.rowsOf(successSchema)));
    const ofEach = [
      ...(await linksOf(await store.scan(words.results.rowsOf(successSchema)))),
      ...(await linksOf(await store.scan(shouted.results.rowsOf(successSchema)))),
    ];
    expect(ofUnion).toEqual([...new Set(ofEach)].sort());
    expect(ofUnion).toHaveLength(ofEach.length - 1);
    expect(await failuresOf(store, words.union(shouted))).toEqual(await failuresOf(store, words));
  });

  it("are, of rows read from another collection, results whose inputs are those rows", async () => {
    const lengths = schema("Length", { length: string() });
    const lengthsOfWords = indexOverRows(words, lengths, ({ data }) => {
      if (data.word === "world") throw new Error("too wide");
      return [{ length: String(data.word.length) }];
    });
    const store = await storeHolding(greeting);
    expect(await successesOf(store, lengthsOfWords)).toEqual([
      [wordOf("hello").link, encodeObject(lengths, { length: "5" }).link],
    ]);
    expect(await failuresOf(store, lengthsOfWords)).toEqual([{ input: wordOf("world").link, error: "too wide" }]);
  });
});
