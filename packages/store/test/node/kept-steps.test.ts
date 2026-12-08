import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Link } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  BlobsBackend,
  CollectionQueryable,
  FunctionTable,
  heldBlobs,
  indexOver,
  NamedFunction,
} from "../../src/index.ts";
import { nodeDatabase } from "../../src/node.ts";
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
    const keptOutcomes = nodeDatabase({ path: join(await makeFolder(), "outcomes.db") });
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    const [queryable, laterQueryable] = [
      await queryableIn(openBlobs(), keptOutcomes),
      await queryableIn(openBlobs(), keptOutcomes),
    ];
    await wordsOf(words.boundTo(await queryable.snapshot()));
    expect(givenLinks).toContain(note.link);
    givenLinks.length = 0;
    const laterWords = words.boundTo(await laterQueryable.snapshot());
    expect(await wordsOf(laterWords)).toEqual(["a", "b", "c"]);
    expect(await failuresOf(laterWords)).toEqual([{ input: wordless.link, error: "no words" }]);
    expect(givenLinks).toEqual([]);
  });

  it("is read by an index over its rows of another store that keeps to the same file, with the schema of the rows", async () => {
    const keptOutcomes = nodeDatabase({ path: join(await makeFolder(), "outcomes.db") });
    const words = wordsCalling(() => {});
    const lengths = indexOverRows(words, lengthSchema, ({ data }) => [{ length: data.word.length }]);
    const [queryable, laterQueryable] = [
      await queryableIn(openBlobs(), keptOutcomes),
      await queryableIn(openBlobs(), keptOutcomes),
    ];
    await wordsOf(words.boundTo(await queryable.snapshot()));
    const read: number[] = [];
    for await (const { data } of lengths.boundTo(await laterQueryable.snapshot())) read.push(data.length);
    expect(read).toEqual([1]);
    expect(await failuresOf(lengths.boundTo(await laterQueryable.snapshot()))).toEqual([]);
  });

  it("is given to another store that keeps to the same file, whose function of the same name and rows is made apart", async () => {
    const keptOutcomes = nodeDatabase({ path: join(await makeFolder(), "outcomes.db") });
    const name = crypto.randomUUID();
    const givenLinks: Link<unknown>[] = [];
    const wordsNamedCalling = (onRead: (link: Link<unknown>) => void) =>
      new NamedFunction(name, "words", wordSchema, wordsOfBlobCalling(onRead));
    const [words, wordsMadeApart] = [wordsNamedCalling(() => {}), wordsNamedCalling((link) => givenLinks.push(link))];
    const queryable = new CollectionQueryable(openBlobs(), new FunctionTable([words]), keptOutcomes);
    await keepIn(queryable.store, first, wordless);
    await wordsOf(indexOver(heldBlobs, words).boundTo(await queryable.snapshot()));
    const otherQueryable = new CollectionQueryable(openBlobs(), new FunctionTable([wordsMadeApart]), keptOutcomes);
    await keepIn(otherQueryable.store, first, wordless);
    const wordsAgain = indexOver(heldBlobs, wordsMadeApart).boundTo(await otherQueryable.snapshot());
    expect(await wordsOf(wordsAgain)).toEqual(["a"]);
    expect(await failuresOf(wordsAgain)).toEqual([{ input: wordless.link, error: "no words" }]);
    expect(givenLinks).toEqual([]);
  });

  it("is not given for a function of another name, or one of the same name with rows of another schema", async () => {
    const keptOutcomes = nodeDatabase({ path: join(await makeFolder(), "outcomes.db") });
    const name = crypto.randomUUID();
    const words = new NamedFunction(
      name,
      "words",
      wordSchema,
      wordsOfBlobCalling(() => {}),
    );
    const queryable = new CollectionQueryable(openBlobs(), new FunctionTable([words]), keptOutcomes);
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
      const otherQueryable = new CollectionQueryable(openBlobs(), new FunctionTable([terms]), keptOutcomes);
      await keepIn(otherQueryable.store, first);
      expect(await wordsOf(indexOver(heldBlobs, terms).boundTo(await otherQueryable.snapshot()))).toEqual(["term"]);
      expect(givenLinks).toContain(first.link);
    }
  });
});

describe("two queryables of one file of blobs", () => {
  it("read the same rows of it, each keeping to a file of its own", async () => {
    const folder = await makeFolder();
    const blobs = nodeDatabase({ path: join(folder, "blobs.db") });
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    const queryable = await queryableIn(openBlobs(blobs), nodeDatabase({ path: join(folder, "outcomes.db") }));
    const other = new CollectionQueryable(
      openBlobs(blobs),
      functionsMade(),
      nodeDatabase({ path: join(folder, "other-outcomes.db") }),
    );
    expect(await wordsOf(words.boundTo(await queryable.snapshot()))).toEqual(["a", "b", "c"]);
    givenLinks.length = 0;
    const otherWords = words.boundTo(await other.snapshot());
    expect(await wordsOf(otherWords)).toEqual(["a", "b", "c"]);
    expect(await failuresOf(otherWords)).toEqual([{ input: wordless.link, error: "no words" }]);
    expect(givenLinks).toContain(first.link);
  });
});
