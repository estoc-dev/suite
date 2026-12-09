import { type EncodedObject, encodeObject, type Link, LinkValue, type ValueMap } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  type Collection,
  CollectionQueryable,
  failureSchema,
  heldBlobs,
  type Source,
  successSchema,
  type UniformCollection,
} from "../src/index.ts";
import { failuresOf, functionsMade, indexOverObjects, indexOverRows } from "./objects.ts";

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

async function queryableHolding(...notes: readonly EncodedObject[]): Promise<CollectionQueryable> {
  const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
  await queryable.store.commit({
    roots: notes.map(({ link }) => link),
    blobs: [...notes.map(({ bytes }) => bytes), ...note.blobs],
  });
  return queryable;
}

const linksOf = async <F extends ValueMap>(source: Source, rows: UniformCollection<F>): Promise<Link<unknown>[]> =>
  (await source.rowsOf(rows)).map(({ link }) => link).sort();

async function successesOf<F extends ValueMap>(source: Source, rows: UniformCollection<F>) {
  const successes: (readonly [input: Link<unknown>, output: Link<unknown>])[] = [];
  for (const { data } of await source.rowsOf(rows.results.rowsOf(successSchema)))
    successes.push([data.input.link, data.output.link]);
  return successes.sort();
}

describe("the results of a uniform collection", () => {
  it("are a success of each row that a mapping gave of a member, which holds the member and the row", async () => {
    const queryable = await queryableHolding(greeting);
    expect(await successesOf(queryable.sourceAt(await queryable.store.snapshot()), words)).toEqual(
      [
        [greeting.link, wordOf("hello").link],
        [greeting.link, wordOf("world").link],
      ].sort(),
    );
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), words)).toEqual([]);
  });

  it("link, in their successes, to the rows of the collection and to no other", async () => {
    const queryable = await queryableHolding(greeting, blank, unread);
    const outputs = (await successesOf(queryable.sourceAt(await queryable.store.snapshot()), words)).map(
      ([, output]) => output,
    );
    expect(outputs.sort()).toEqual(await linksOf(queryable.sourceAt(await queryable.store.snapshot()), words));
  });

  it("are none of a member that a mapping gave no row of", async () => {
    const queryable = await queryableHolding(blank);
    expect(
      await linksOf(queryable.sourceAt(await queryable.store.snapshot()), words.results.rowsOf(successSchema)),
    ).toEqual([]);
    expect(
      await linksOf(queryable.sourceAt(await queryable.store.snapshot()), words.results.rowsOf(failureSchema)),
    ).toEqual([]);
  });

  it("are one failure, and no success, of a member that a mapping threw on after it gave rows", async () => {
    const queryable = await queryableHolding(unread);
    expect(await successesOf(queryable.sourceAt(await queryable.store.snapshot()), words)).toEqual([]);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), words)).toEqual([
      { input: unread.link, error: "!unread is not read" },
    ]);
  });

  it("hold, of a mapping that threw a message with a lone surrogate in it, a failure with U+FFFD in its place, and the other rows are given", async () => {
    const whole = indexOverObjects(heldBlobs, note, word, ({ data: { text } }) => {
      if (text === "") throw new Error("\ud83c is half a character");
      return [{ word: text }];
    });
    const hello = noteOf("hello");
    const queryable = await queryableHolding(hello, blank);
    expect(await linksOf(queryable.sourceAt(await queryable.store.snapshot()), whole)).toEqual([wordOf("hello").link]);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), whole)).toEqual([
      { input: blank.link, error: "\ufffd is half a character" },
    ]);
  });

  it("hold in a later snapshot those of what was written since", async () => {
    const queryable = await queryableHolding(unread);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), words)).toHaveLength(1);
    const later = noteOf("!later");
    await queryable.store.commit({ roots: [later.link], blobs: [later.bytes] });
    expect(
      (await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), words)).map(({ input }) => input).sort(),
    ).toEqual([unread.link, later.link].sort());
  });

  it("are selected by what a field holds, as the rows of any schema are", async () => {
    const queryable = await queryableHolding(unread, noteOf("!other"));
    const ofUnread = words.results.rowsOf(failureSchema).rowsWhere("input", new LinkValue(unread.link));
    const errors: string[] = [];
    for (const { data } of await queryable.sourceAt(await queryable.store.snapshot()).rowsOf(ofUnread))
      errors.push(data.error);
    expect(errors).toEqual(["!unread is not read"]);
  });

  it("are, of the rows that hold a value, those of every row the value is asked of", async () => {
    const queryable = await queryableHolding(greeting, unread);
    const snapshot = queryable.sourceAt(await queryable.store.snapshot());
    const hello = words.rowsWhere("word", "hello");
    expect(await successesOf(snapshot, hello)).toEqual(await successesOf(snapshot, words));
    expect(await failuresOf(snapshot, hello)).toEqual(await failuresOf(snapshot, words));
    expect(await failuresOf(snapshot, hello)).toHaveLength(1);
  });

  it("are, of a union, the results of each collection in it, with one success where two gave the same row of a member", async () => {
    const shouted = indexOverObjects(heldBlobs, note, word, ({ data: { text } }) =>
      text.split(" ").map((each) => ({ word: each === "hello" ? each : each.toUpperCase() })),
    );
    const queryable = await queryableHolding(greeting, unread);
    const ofUnion = await linksOf(
      queryable.sourceAt(await queryable.store.snapshot()),
      words.union(shouted).results.rowsOf(successSchema),
    );
    const ofEach = [
      ...(await linksOf(queryable.sourceAt(await queryable.store.snapshot()), words.results.rowsOf(successSchema))),
      ...(await linksOf(queryable.sourceAt(await queryable.store.snapshot()), shouted.results.rowsOf(successSchema))),
    ];
    expect(ofUnion).toEqual([...new Set(ofEach)].sort());
    expect(ofUnion).toHaveLength(ofEach.length - 1);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), words.union(shouted))).toEqual(
      await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), words),
    );
  });

  it("are, of rows read from another collection, results whose inputs are those rows", async () => {
    const lengths = schema("Length", { length: string() });
    const lengthsOfWords = indexOverRows(words, lengths, ({ data }) => {
      if (data.word === "world") throw new Error("too wide");
      return [{ length: String(data.word.length) }];
    });
    const queryable = await queryableHolding(greeting);
    expect(await successesOf(queryable.sourceAt(await queryable.store.snapshot()), lengthsOfWords)).toEqual([
      [wordOf("hello").link, encodeObject(lengths, { length: "5" }).link],
    ]);
    expect(await failuresOf(queryable.sourceAt(await queryable.store.snapshot()), lengthsOfWords)).toEqual([
      { input: wordOf("world").link, error: "too wide" },
    ]);
  });
});
