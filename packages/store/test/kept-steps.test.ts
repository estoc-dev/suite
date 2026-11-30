import { blobsOf, encodeObject, type Link, readObjectFitting } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  collectionOf,
  heldBlobs,
  indexOver,
  type KeptOutcome,
  memberObjectOf,
  type RowOrder,
  SqliteBackend,
  Store,
  type UniformCollection,
} from "../src/index.ts";
import { memoryDatabases } from "./databases.ts";
import { failuresOf } from "./objects.ts";
import {
  first,
  keepIn,
  lengthSchema,
  note,
  second,
  storeIn,
  wordless,
  wordSchema,
  wordsCalling,
  wordsOf,
} from "./words.ts";

const newStore = (backend = new SqliteBackend(memoryDatabases())) => new Store(backend);

describe("what an index gave of a blob", () => {
  it("is kept for a snapshot taken before the one it was read of, where it gave no row as where it gave some", async () => {
    const store = newStore();
    await keepIn(store, first);
    const earlier = await store.snapshot();
    await keepIn(store, second);
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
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
    const words = wordsCalling((link) => givenLinks.push(link));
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
    const words = wordsCalling((link) => givenLinks.push(link));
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
    const words = wordsCalling((link) => givenLinks.push(link));
    const snapshot = await store.snapshot();
    await wordsOf(words.boundTo(snapshot));
    givenLinks.length = 0;
    const uppercaseWords = indexOver(heldBlobs, wordSchema, "uppercase words", async function* ({ link }, reader) {
      const object = await readObjectFitting(reader, link, note);
      if (object !== undefined) yield { word: object.data.text.toUpperCase() };
    });
    expect(await wordsOf(words.union(uppercaseWords).boundTo(snapshot))).toEqual(["A", "a"]);
    expect(givenLinks).toEqual([]);
  });

  it("is kept for an index made apart under the same name, with rows of the same schema", async () => {
    const store = newStore();
    await keepIn(store, first, wordless);
    await wordsOf(wordsCalling(() => {}).boundTo(await store.snapshot()));
    const givenLinks: Link<unknown>[] = [];
    const wordsAgain = wordsCalling((link) => givenLinks.push(link)).boundTo(await store.snapshot());
    expect(await wordsOf(wordsAgain)).toEqual(["a"]);
    expect(await failuresOf(wordsAgain)).toEqual([{ input: wordless.link, error: "no words" }]);
    expect(givenLinks).toEqual([]);
  });

  it("is not kept for an index under another name, or with rows of another schema", async () => {
    const store = newStore();
    await keepIn(store, first);
    const snapshot = await store.snapshot();
    await wordsOf(wordsCalling(() => {}).boundTo(snapshot));
    const termSchema = schema("Term", { word: string() });
    for (const [rowSchema, name] of [
      [wordSchema, "terms"],
      [termSchema, "words"],
    ] as const) {
      const givenLinks: Link<unknown>[] = [];
      const terms = indexOver(heldBlobs, rowSchema, name, ({ link }) => {
        givenLinks.push(link);
        return [{ word: "term" }];
      });
      expect(await wordsOf(terms.boundTo(snapshot))).toEqual(["term"]);
      expect(givenLinks).toContain(first.link);
    }
  });

  it("is kept of a reading in which the store then fails to give another blob", async () => {
    const diskError = new Error("the disk is gone");
    let isGone = false;
    const store = newStore(
      new (class extends SqliteBackend {
        override get(link: Link<unknown>) {
          return isGone && link === second.link ? Promise.reject(diskError) : super.get(link);
        }
      })(memoryDatabases()),
    );
    await keepIn(store, first);
    await keepIn(store, second);
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    isGone = true;
    await expect(wordsOf(words.boundTo(await store.snapshot()))).rejects.toBe(diskError);
    expect(givenLinks).toContain(first.link);
    isGone = false;
    givenLinks.length = 0;
    expect(await wordsOf(words.boundTo(await store.snapshot()))).toEqual(["a", "b", "c"]);
    expect(givenLinks).toEqual([second.link]);
  });
});

describe("what rows that paths or a schema give took of a blob", () => {
  const text = memberObjectOf(note).field("text");
  const textSchema = schema("Text", { text: string() });

  async function storeCalling(onRequest: (link: Link<unknown>) => void): Promise<Store> {
    const store = newStore(
      new (class extends SqliteBackend {
        override get(link: Link<unknown>) {
          onRequest(link);
          return super.get(link);
        }
      })(memoryDatabases()),
    );
    await keepIn(store, first, second);
    return store;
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
    const store = await storeCalling((link) => requestedLinks.push(link));
    const texts = await textsOf(rows().boundTo(await store.snapshot()));
    expect(requestedLinks).toContain(first.link);
    requestedLinks.length = 0;
    expect(await textsOf(rows().boundTo(await store.snapshot()))).toEqual(texts);
    expect(requestedLinks).toEqual([]);
  });
});

describe("what a store kept of a blob", () => {
  const rowOf = (word: string) => encodeObject(wordSchema, { word });

  it("is not read by an index over its rows where the bytes kept for a row are those of another", async () => {
    let isDamaged = true;
    const store = await storeIn(
      new (class extends SqliteBackend {
        override async keptObjectAt(link: Link<unknown>) {
          return isDamaged && link === rowOf("c").link ? rowOf("d").bytes : super.keptObjectAt(link);
        }
      })(memoryDatabases()),
    );
    const lengths = indexOver(
      wordsCalling(() => {}),
      lengthSchema,
      "lengths of words",
      () => [{ length: 1 }],
    );
    const lengthsRead = async () => {
      const read: number[] = [];
      for await (const { data } of lengths.boundTo(await store.snapshot())) read.push(data.length);
      return read;
    };
    await expect(lengthsRead()).rejects.toThrow(`the backend keeps another blob under ${rowOf("c").link}`);
    isDamaged = false;
    expect(await lengthsRead()).toEqual([1]);
    expect(await failuresOf(lengths.boundTo(await store.snapshot()))).toEqual([]);
  });

  it("is refused where no bytes are kept for a row of it", async () => {
    const store = await storeIn(
      new (class extends SqliteBackend {
        override async keep(
          mapping: Link<unknown>,
          input: Link<unknown>,
          outcome: KeptOutcome,
          objects: ReadonlyMap<Link<unknown>, Uint8Array>,
        ) {
          const objectsKept = new Map([...objects].filter(([link]) => link !== rowOf("c").link));
          return super.keep(mapping, input, outcome, objectsKept);
        }
      })(memoryDatabases()),
    );
    const words = wordsCalling(() => {});
    await expect(wordsOf(words.boundTo(await store.snapshot()))).rejects.toThrow(
      `an outcome kept gives ${rowOf("c").link}, and no bytes are kept for it`,
    );
  });

  it("is refused where the bytes kept for a row of it are those of another row", async () => {
    const store = await storeIn(
      new (class extends SqliteBackend {
        override async rowsInOrder(order: RowOrder) {
          const objects = await super.rowsInOrder(order);
          return objects.map((kept) => (kept.link === rowOf("c").link ? { ...kept, bytes: rowOf("d").bytes } : kept));
        }
      })(memoryDatabases()),
    );
    const words = wordsCalling(() => {});
    await expect(wordsOf(words.boundTo(await store.snapshot()))).rejects.toThrow(
      `the blob given for ${rowOf("c").link} is another blob`,
    );
  });
});
