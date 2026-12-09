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
    await wordsOf(words.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    expect(givenLinks).toContain(note.link);
    givenLinks.length = 0;
    const laterWords = words.boundTo(laterQueryable.collectionOf(await laterQueryable.store.snapshot()));
    expect(await wordsOf(laterWords)).toEqual(["a", "b", "c"]);
    expect(await failuresOf(laterWords)).toEqual([{ input: wordless.link, error: "no words" }]);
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
    await wordsOf(words.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    const read: number[] = [];
    for await (const { data } of lengths.boundTo(laterQueryable.collectionOf(await laterQueryable.store.snapshot())))
      read.push(data.length);
    expect(read).toEqual([1]);
    expect(
      await failuresOf(lengths.boundTo(laterQueryable.collectionOf(await laterQueryable.store.snapshot()))),
    ).toEqual([]);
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
    await wordsOf(heldBlobs.rowsOfFunction(words).boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    const otherQueryable = new CollectionQueryable(
      new Store(openBlobs()),
      new FunctionTable([wordsMadeApart]),
      keptOutcomes,
    );
    await keepIn(otherQueryable.store, first, wordless);
    const wordsAgain = heldBlobs
      .rowsOfFunction(wordsMadeApart)
      .boundTo(otherQueryable.collectionOf(await otherQueryable.store.snapshot()));
    expect(await wordsOf(wordsAgain)).toEqual(["a"]);
    expect(await failuresOf(wordsAgain)).toEqual([{ input: wordless.link, error: "no words" }]);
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
    await wordsOf(heldBlobs.rowsOfFunction(words).boundTo(queryable.collectionOf(await queryable.store.snapshot())));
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
        await wordsOf(
          heldBlobs.rowsOfFunction(terms).boundTo(otherQueryable.collectionOf(await otherQueryable.store.snapshot())),
        ),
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
    expect(await wordsOf(words.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([
      "a",
      "b",
      "c",
    ]);
    givenLinks.length = 0;
    const otherWords = words.boundTo(other.collectionOf(await other.store.snapshot()));
    expect(await wordsOf(otherWords)).toEqual(["a", "b", "c"]);
    expect(await failuresOf(otherWords)).toEqual([{ input: wordless.link, error: "no words" }]);
    expect(givenLinks).toContain(first.link);
  });
});
