import { blobsOf, encodeObject, type Link } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  BlobsBackend,
  CollectionQueryable,
  collectionOf,
  FunctionTable,
  heldBlobs,
  indexOver,
  type KeptOutcome,
  memberObjectOf,
  NamedFunction,
  OutcomesBackend,
  type RowOrder,
  type UniformCollection,
} from "../src/index.ts";
import { memoryDatabases } from "./databases.ts";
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
  wordsOfBlobCalling,
} from "./words.ts";

const newQueryable = (backend = new BlobsBackend(memoryDatabases())) =>
  new CollectionQueryable(new OutcomesBackend(backend), functionsMade());

describe("what an index gave of a blob", () => {
  it("is kept for a snapshot taken before the one it was read of, where it gave no row as where it gave some", async () => {
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    const queryable = newQueryable();
    await keepIn(queryable.store, first);
    const earlier = await queryable.snapshot();
    await keepIn(queryable.store, second);
    expect(await wordsOf(words.boundTo(await queryable.snapshot()))).toEqual(["a", "b", "c"]);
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
    const earlier = await queryable.snapshot();
    await keepIn(queryable.store, first);
    await wordsOf(words.boundTo(await queryable.snapshot()));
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
    expect(await wordsOf(words.boundTo(await queryable.snapshot()))).toEqual(["a", "b", "c"]);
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
    const snapshot = await queryable.snapshot();
    await wordsOf(words.boundTo(snapshot));
    givenLinks.length = 0;
    expect(await wordsOf(words.union(uppercaseWords).boundTo(snapshot))).toEqual(["A", "a"]);
    expect(givenLinks).toEqual([]);
  });

  it("is kept for another store of the backend, whose function of the same name and rows is made apart", async () => {
    const backend = new BlobsBackend(memoryDatabases());
    const name = crypto.randomUUID();
    const givenLinks: Link<unknown>[] = [];
    const wordsNamedCalling = (onRead: (link: Link<unknown>) => void) =>
      new NamedFunction(name, "words", wordSchema, wordsOfBlobCalling(onRead));
    const [words, wordsMadeApart] = [wordsNamedCalling(() => {}), wordsNamedCalling((link) => givenLinks.push(link))];
    const queryable = new CollectionQueryable(new OutcomesBackend(backend), new FunctionTable([words]));
    await keepIn(queryable.store, first, wordless);
    await wordsOf(indexOver(heldBlobs, words).boundTo(await queryable.snapshot()));
    const otherQueryable = new CollectionQueryable(new OutcomesBackend(backend), new FunctionTable([wordsMadeApart]));
    const wordsAgain = indexOver(heldBlobs, wordsMadeApart).boundTo(await otherQueryable.snapshot());
    expect(await wordsOf(wordsAgain)).toEqual(["a"]);
    expect(await failuresOf(wordsAgain)).toEqual([{ input: wordless.link, error: "no words" }]);
    expect(givenLinks).toEqual([]);
  });

  it("is not kept for a function of another name, or one of the same name with rows of another schema", async () => {
    const backend = new BlobsBackend(memoryDatabases());
    const name = crypto.randomUUID();
    const words = new NamedFunction(
      name,
      "words",
      wordSchema,
      wordsOfBlobCalling(() => {}),
    );
    const queryable = new CollectionQueryable(new OutcomesBackend(backend), new FunctionTable([words]));
    await keepIn(queryable.store, first);
    await wordsOf(indexOver(heldBlobs, words).boundTo(await queryable.snapshot()));
    const termSchema = schema("Term", { word: string() });
    for (const [rows, termsName] of [
      [wordSchema, crypto.randomUUID()],
      [termSchema, name],
    ] as const) {
      const givenLinks: Link<unknown>[] = [];
      const terms = new NamedFunction(termsName, "terms", rows, ({ link }) => {
        givenLinks.push(link);
        return [{ word: "term" }];
      });
      const otherQueryable = new CollectionQueryable(new OutcomesBackend(backend), new FunctionTable([terms]));
      expect(await wordsOf(indexOver(heldBlobs, terms).boundTo(await otherQueryable.snapshot()))).toEqual(["term"]);
      expect(givenLinks).toContain(first.link);
    }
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
      })(memoryDatabases()),
    );
    await keepIn(queryable.store, first);
    await keepIn(queryable.store, second);
    isGone = true;
    await expect(wordsOf(words.boundTo(await queryable.snapshot()))).rejects.toBe(diskError);
    expect(givenLinks).toContain(first.link);
    isGone = false;
    givenLinks.length = 0;
    expect(await wordsOf(words.boundTo(await queryable.snapshot()))).toEqual(["a", "b", "c"]);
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
      })(memoryDatabases()),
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
    const texts = await textsOf(rows().boundTo(await queryable.snapshot()));
    expect(requestedLinks).toContain(first.link);
    requestedLinks.length = 0;
    expect(await textsOf(rows().boundTo(await queryable.snapshot()))).toEqual(texts);
    expect(requestedLinks).toEqual([]);
  });
});

describe("what a store kept of a blob", () => {
  const rowOf = (word: string) => encodeObject(wordSchema, { word });

  it("is not read by an index over its rows where the bytes kept for a row are those of another", async () => {
    let isDamaged = true;
    const lengths = indexOver(
      wordsCalling(() => {}),
      functionGiving(lengthSchema, () => [{ length: 1 }]),
    );
    const queryable = await queryableIn(
      new (class extends OutcomesBackend {
        override async keptObjectAt(link: Link<unknown>) {
          return isDamaged && link === rowOf("c").link ? rowOf("d").bytes : super.keptObjectAt(link);
        }
      })(new BlobsBackend(memoryDatabases())),
    );
    const lengthsRead = async () => {
      const read: number[] = [];
      for await (const { data } of lengths.boundTo(await queryable.snapshot())) read.push(data.length);
      return read;
    };
    await expect(lengthsRead()).rejects.toThrow(`the backend keeps another blob under ${rowOf("c").link}`);
    isDamaged = false;
    expect(await lengthsRead()).toEqual([1]);
    expect(await failuresOf(lengths.boundTo(await queryable.snapshot()))).toEqual([]);
  });

  it("is refused where no bytes are kept for a row of it", async () => {
    const words = wordsCalling(() => {});
    const queryable = await queryableIn(
      new (class extends OutcomesBackend {
        override async keep(
          mapping: Link<unknown>,
          input: Link<unknown>,
          outcome: KeptOutcome,
          objects: ReadonlyMap<Link<unknown>, Uint8Array>,
        ) {
          const objectsKept = new Map([...objects].filter(([link]) => link !== rowOf("c").link));
          return super.keep(mapping, input, outcome, objectsKept);
        }
      })(new BlobsBackend(memoryDatabases())),
    );
    await expect(wordsOf(words.boundTo(await queryable.snapshot()))).rejects.toThrow(
      `an outcome kept gives ${rowOf("c").link}, and no bytes are kept for it`,
    );
  });

  it("is refused where the bytes kept for a row of it are those of another row", async () => {
    const words = wordsCalling(() => {});
    const queryable = await queryableIn(
      new (class extends OutcomesBackend {
        override async rowsInOrder(order: RowOrder) {
          const objects = await super.rowsInOrder(order);
          return objects.map((kept) => (kept.link === rowOf("c").link ? { ...kept, bytes: rowOf("d").bytes } : kept));
        }
      })(new BlobsBackend(memoryDatabases())),
    );
    await expect(wordsOf(words.boundTo(await queryable.snapshot()))).rejects.toThrow(
      `the blob given for ${rowOf("c").link} is another blob`,
    );
  });
});
