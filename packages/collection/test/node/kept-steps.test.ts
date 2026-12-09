import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Link } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { describe, expect, it, onTestFinished } from "vitest";
import { CollectionQueryable, FunctionTable, heldBlobs, NamedFunction } from "../../src/index.ts";
import { failuresOf, functionsMade, indexOverRows } from "../objects.ts";
import {
  first,
  keepIn,
  lengthSchema,
  note,
  queryableIn,
  wordless,
  wordSchema,
  wordsCalling,
  wordsOf,
  wordsOfBlobCalling,
} from "../words.ts";

async function makeFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "kept-steps-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return folder;
}

function openBlobs(database = nodeDatabase()): BlobsBackend {
  const backend = new BlobsBackend(database);
  onTestFinished(() => backend.close());
  return backend;
}

describe("what a store kept of a blob", () => {
  it("is given to another store that keeps to the same file, where the index gave rows, gave none, or failed", async () => {
    const keptOutcomes = nodeDatabase(join(await makeFolder(), "outcomes.db"));
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    const [queryable, laterQueryable] = [
      await queryableIn(openBlobs(), keptOutcomes),
      await queryableIn(openBlobs(), keptOutcomes),
    ];
    await wordsOf(queryable.sourceAt(await queryable.store.snapshot()), words);
    expect(givenLinks).toContain(note.link);
    givenLinks.length = 0;
    const later = laterQueryable.sourceAt(await laterQueryable.store.snapshot());
    expect(await wordsOf(later, words)).toEqual(["a", "b", "c"]);
    expect(await failuresOf(later, words)).toEqual([{ input: wordless.link, error: "no words" }]);
    expect(givenLinks).toEqual([]);
  });

  it("is read by an index over its rows of another store that keeps to the same file, with the schema of the rows", async () => {
    const keptOutcomes = nodeDatabase(join(await makeFolder(), "outcomes.db"));
    const words = wordsCalling(() => {});
    const lengths = indexOverRows(words, lengthSchema, ({ data }) => [{ length: data.word.length }]);
    const [queryable, laterQueryable] = [
      await queryableIn(openBlobs(), keptOutcomes),
      await queryableIn(openBlobs(), keptOutcomes),
    ];
    await wordsOf(queryable.sourceAt(await queryable.store.snapshot()), words);
    const read: number[] = [];
    for (const { data } of await laterQueryable.sourceAt(await laterQueryable.store.snapshot()).rowsOf(lengths))
      read.push(data.length);
    expect(read).toEqual([1]);
    expect(await failuresOf(laterQueryable.sourceAt(await laterQueryable.store.snapshot()), lengths)).toEqual([]);
  });

  it("is given to another store that keeps to the same file, whose function of the same name and rows is made apart", async () => {
    const keptOutcomes = nodeDatabase(join(await makeFolder(), "outcomes.db"));
    const name = crypto.randomUUID();
    const givenLinks: Link<unknown>[] = [];
    const wordsNamedCalling = (onRead: (link: Link<unknown>) => void) =>
      new NamedFunction(name, "words", wordSchema, wordsOfBlobCalling(onRead));
    const [words, wordsMadeApart] = [wordsNamedCalling(() => {}), wordsNamedCalling((link) => givenLinks.push(link))];
    const queryable = new CollectionQueryable(new Store(openBlobs()), new FunctionTable([words]), keptOutcomes);
    await keepIn(queryable.store, first, wordless);
    await wordsOf(queryable.sourceAt(await queryable.store.snapshot()), heldBlobs.rowsOfFunction(words));
    const otherQueryable = new CollectionQueryable(
      new Store(openBlobs()),
      new FunctionTable([wordsMadeApart]),
      keptOutcomes,
    );
    await keepIn(otherQueryable.store, first, wordless);
    const snapshot = otherQueryable.sourceAt(await otherQueryable.store.snapshot());
    const wordsAgain = heldBlobs.rowsOfFunction(wordsMadeApart);
    expect(await wordsOf(snapshot, wordsAgain)).toEqual(["a"]);
    expect(await failuresOf(snapshot, wordsAgain)).toEqual([{ input: wordless.link, error: "no words" }]);
    expect(givenLinks).toEqual([]);
  });

  it("is not given for a function of another name, or one of the same name with rows of another schema", async () => {
    const keptOutcomes = nodeDatabase(join(await makeFolder(), "outcomes.db"));
    const name = crypto.randomUUID();
    const words = new NamedFunction(
      name,
      "words",
      wordSchema,
      wordsOfBlobCalling(() => {}),
    );
    const queryable = new CollectionQueryable(new Store(openBlobs()), new FunctionTable([words]), keptOutcomes);
    await keepIn(queryable.store, first);
    await wordsOf(queryable.sourceAt(await queryable.store.snapshot()), heldBlobs.rowsOfFunction(words));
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
      const otherQueryable = new CollectionQueryable(new Store(openBlobs()), new FunctionTable([terms]), keptOutcomes);
      await keepIn(otherQueryable.store, first);
      expect(
        await wordsOf(otherQueryable.sourceAt(await otherQueryable.store.snapshot()), heldBlobs.rowsOfFunction(terms)),
      ).toEqual(["term"]);
      expect(givenLinks).toContain(first.link);
    }
  });
});

describe("two queryables of one file of blobs", () => {
  it("read the same rows of it, each keeping to a file of its own", async () => {
    const folder = await makeFolder();
    const blobs = nodeDatabase(join(folder, "blobs.db"));
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    const queryable = await queryableIn(openBlobs(blobs), nodeDatabase(join(folder, "outcomes.db")));
    const other = new CollectionQueryable(
      new Store(openBlobs(blobs)),
      functionsMade(),
      nodeDatabase(join(folder, "other-outcomes.db")),
    );
    expect(await wordsOf(queryable.sourceAt(await queryable.store.snapshot()), words)).toEqual(["a", "b", "c"]);
    givenLinks.length = 0;
    const snapshot = other.sourceAt(await other.store.snapshot());
    expect(await wordsOf(snapshot, words)).toEqual(["a", "b", "c"]);
    expect(await failuresOf(snapshot, words)).toEqual([{ input: wordless.link, error: "no words" }]);
    expect(givenLinks).toContain(first.link);
  });
});
