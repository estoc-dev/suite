import { blobsOf, encodeObject, type Link } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { runOn, sql } from "@estoc/store/sqlite";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  CollectionQueryable,
  collectionOf,
  heldBlobs,
  indexOver,
  memberObjectOf,
  type UniformCollection,
} from "../src/index.ts";
import { failuresOf, functionGiving, functionsMade, indexOverObjects } from "./objects.ts";
import {
  first,
  keepIn,
  lengthSchema,
  note,
  queryableIn,
  second,
  wordless,
  wordSchema,
  wordsCalling,
  wordsOf,
} from "./words.ts";

const newQueryable = (backend = new BlobsBackend(memoryDatabase())) =>
  new CollectionQueryable(new Store(backend), functionsMade());

describe("what an index gave of a blob", () => {
  it("is kept for a snapshot taken before the one it was read of, where it gave no row as where it gave some", async () => {
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    const queryable = newQueryable();
    await keepIn(queryable.store, first);
    const earlier = queryable.collectionOf(await queryable.store.snapshot());
    await keepIn(queryable.store, second);
    expect(await wordsOf(words.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(givenLinks).toContain(note.link);
    givenLinks.length = 0;
    expect(await wordsOf(words.boundTo(earlier))).toEqual(["a"]);
    expect(givenLinks).toEqual([]);
  });

  it("is kept for a snapshot taken before the one it was read of, where it failed", async () => {
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    const queryable = newQueryable();
    await keepIn(queryable.store, wordless);
    const earlier = queryable.collectionOf(await queryable.store.snapshot());
    await keepIn(queryable.store, first);
    await wordsOf(words.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    givenLinks.length = 0;
    expect(await failuresOf(words.boundTo(earlier))).toEqual([{ input: wordless.link, error: "no words" }]);
    expect(givenLinks).toEqual([]);
  });

  it("is kept for a collection object that lists the blob, and what it gave there for a snapshot", async () => {
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    const queryable = newQueryable();
    await keepIn(queryable.store, first, second);
    const collection = collectionOf([first.link]);
    await queryable.store.commit({ roots: [collection.link], blobs: blobsOf(collection) });
    expect(await wordsOf(words.boundTo(await queryable.heldCollection(collection.link)))).toEqual(["a"]);
    expect(givenLinks).toEqual([first.link]);
    expect(await wordsOf(words.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(givenLinks.filter((link) => link === first.link)).toHaveLength(1);
    givenLinks.length = 0;
    const both = collectionOf([first.link, second.link].sort());
    await queryable.store.commit({ roots: [both.link], blobs: blobsOf(both) });
    expect(await wordsOf(words.boundTo(await queryable.heldCollection(both.link)))).toEqual(["a", "b", "c"]);
    expect(givenLinks).toEqual([]);
  });

  it("is kept for a union that the index is in", async () => {
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    const uppercaseWords = indexOverObjects(heldBlobs, note, wordSchema, ({ data }) => [
      { word: data.text.toUpperCase() },
    ]);
    const queryable = newQueryable();
    await keepIn(queryable.store, first);
    const snapshot = queryable.collectionOf(await queryable.store.snapshot());
    await wordsOf(words.boundTo(snapshot));
    givenLinks.length = 0;
    expect(await wordsOf(words.union(uppercaseWords).boundTo(snapshot))).toEqual(["A", "a"]);
    expect(givenLinks).toEqual([]);
  });

  it("is kept of a reading in which the store then fails to give another blob", async () => {
    const diskError = new Error("the disk is gone");
    let isGone = false;
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    const queryable = newQueryable(
      new (class extends BlobsBackend {
        override get(link: Link<unknown>) {
          return isGone && link === second.link ? Promise.reject(diskError) : super.get(link);
        }
      })(memoryDatabase()),
    );
    await keepIn(queryable.store, first);
    await keepIn(queryable.store, second);
    isGone = true;
    await expect(wordsOf(words.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).rejects.toBe(
      diskError,
    );
    expect(givenLinks).toContain(first.link);
    isGone = false;
    givenLinks.length = 0;
    expect(await wordsOf(words.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(givenLinks).toEqual([second.link]);
  });
});

describe("what rows that paths or a schema give took of a blob", () => {
  const text = memberObjectOf(note).field("text");
  const textSchema = schema("Text", { text: string() });

  async function queryableCalling(onRequest: (link: Link<unknown>) => void): Promise<CollectionQueryable> {
    const queryable = newQueryable(
      new (class extends BlobsBackend {
        override get(link: Link<unknown>) {
          onRequest(link);
          return super.get(link);
        }
      })(memoryDatabase()),
    );
    await keepIn(queryable.store, first, second);
    return queryable;
  }

  async function textsOf(rows: UniformCollection<{ readonly text: string }>): Promise<string[]> {
    const texts: string[] = [];
    for await (const { data } of rows.orderedBy("text")) texts.push(data.text);
    return texts;
  }

  const rowsMadeAnew = {
    "the objects of a schema": () => heldBlobs.rowsOf(note),
    "rows that paths give": () => heldBlobs.rowsTaking(textSchema, { text }),
    "the rows that hold a value": () => heldBlobs.rowsOf(note).rowsWhere("text", "a"),
  };

  it.each(Object.entries(rowsMadeAnew))("is kept for %s that are made apart", async (_, rows) => {
    const requestedLinks: Link<unknown>[] = [];
    const queryable = await queryableCalling((link) => requestedLinks.push(link));
    const texts = await textsOf(rows().boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    expect(requestedLinks).toContain(first.link);
    requestedLinks.length = 0;
    expect(await textsOf(rows().boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(texts);
    expect(requestedLinks).toEqual([]);
  });
});

describe("what a store kept of a blob", () => {
  const rowOf = (word: string) => encodeObject(wordSchema, { word });

  const keepUnder = (backend: BlobsBackend, link: Link<unknown>, bytes: Uint8Array) =>
    runOn(backend.connection, sql`UPDATE kept.objects SET bytes = ${bytes} WHERE link = ${link}`);

  it("is not read by an index over its rows where the bytes kept for a row are those of another", async () => {
    const words = wordsCalling(() => {});
    const lengths = indexOver(
      words,
      functionGiving(lengthSchema, () => [{ length: 1 }]),
    );
    const backend = new BlobsBackend(memoryDatabase());
    const queryable = await queryableIn(backend);
    const lengthsRead = async () => {
      const read: number[] = [];
      for await (const { data } of lengths.boundTo(queryable.collectionOf(await queryable.store.snapshot())))
        read.push(data.length);
      return read;
    };
    await wordsOf(words.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    keepUnder(backend, rowOf("c").link, rowOf("d").bytes);
    await expect(lengthsRead()).rejects.toThrow(`the backend keeps another blob under ${rowOf("c").link}`);
    keepUnder(backend, rowOf("c").link, rowOf("c").bytes);
    expect(await lengthsRead()).toEqual([1]);
    expect(await failuresOf(lengths.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
  });

  it("is refused where no bytes are kept for a row of it", async () => {
    const words = wordsCalling(() => {});
    const backend = new BlobsBackend(memoryDatabase());
    const queryable = await queryableIn(backend);
    await wordsOf(words.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    runOn(backend.connection, sql`DELETE FROM kept.objects WHERE link = ${rowOf("c").link}`);
    await expect(wordsOf(words.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).rejects.toThrow(
      `an outcome kept gives ${rowOf("c").link}, and no bytes are kept for it`,
    );
  });

  it("is refused where the bytes kept for a row of it are those of another row", async () => {
    const words = wordsCalling(() => {});
    const backend = new BlobsBackend(memoryDatabase());
    const queryable = await queryableIn(backend);
    await wordsOf(words.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    keepUnder(backend, rowOf("c").link, rowOf("d").bytes);
    await expect(wordsOf(words.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).rejects.toThrow(
      `the blob given for ${rowOf("c").link} is another blob`,
    );
  });
});
