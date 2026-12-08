import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Link } from "@estoc/object";
import { describe, expect, it, onTestFinished } from "vitest";
import { BlobsBackend, CollectionQueryable, OutcomesBackend } from "../../src/index.ts";
import { nodeDatabases } from "../../src/node.ts";
import { failuresOf, functionsMade, indexOverRows } from "../objects.ts";
import { first, lengthSchema, note, queryableIn, wordless, wordsCalling, wordsOf } from "../words.ts";

describe("what a store kept of a blob", () => {
  it("is given to another store that keeps to the same file, where the index gave rows, gave none, or failed", async () => {
    const folder = await mkdtemp(join(tmpdir(), "kept-steps-"));
    const keptOutcomesFile = { path: join(folder, "outcomes.db") };
    const backends = [
      new BlobsBackend(nodeDatabases({ keptOutcomesFile })),
      new BlobsBackend(nodeDatabases({ keptOutcomesFile })),
    ] as const;
    onTestFinished(async () => {
      for (const backend of backends) backend.close();
      await rm(folder, { recursive: true });
    });
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    const [queryable, laterQueryable] = [
      await queryableIn(new OutcomesBackend(backends[0])),
      await queryableIn(new OutcomesBackend(backends[1])),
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
    const folder = await mkdtemp(join(tmpdir(), "kept-steps-"));
    const keptOutcomesFile = { path: join(folder, "outcomes.db") };
    const backends = [
      new BlobsBackend(nodeDatabases({ keptOutcomesFile })),
      new BlobsBackend(nodeDatabases({ keptOutcomesFile })),
    ] as const;
    onTestFinished(async () => {
      for (const backend of backends) backend.close();
      await rm(folder, { recursive: true });
    });
    const words = wordsCalling(() => {});
    const lengths = indexOverRows(words, lengthSchema, ({ data }) => [{ length: data.word.length }]);
    const [queryable, laterQueryable] = [
      await queryableIn(new OutcomesBackend(backends[0])),
      await queryableIn(new OutcomesBackend(backends[1])),
    ];
    await wordsOf(words.boundTo(await queryable.snapshot()));
    const read: number[] = [];
    for await (const { data } of lengths.boundTo(await laterQueryable.snapshot())) read.push(data.length);
    expect(read).toEqual([1]);
    expect(await failuresOf(lengths.boundTo(await laterQueryable.snapshot()))).toEqual([]);
  });
});

describe("two queryables of one file of blobs", () => {
  it("read the same rows of it, each keeping to a file of its own", async () => {
    const folder = await mkdtemp(join(tmpdir(), "kept-steps-"));
    const blobsFile = { path: join(folder, "blobs.db") };
    const backends = [
      new BlobsBackend(nodeDatabases({ blobsFile, keptOutcomesFile: { path: join(folder, "outcomes.db") } })),
      new BlobsBackend(nodeDatabases({ blobsFile, keptOutcomesFile: { path: join(folder, "other-outcomes.db") } })),
    ] as const;
    onTestFinished(async () => {
      for (const backend of backends) backend.close();
      await rm(folder, { recursive: true });
    });
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    const queryable = await queryableIn(new OutcomesBackend(backends[0]));
    const other = new CollectionQueryable(new OutcomesBackend(backends[1]), functionsMade());
    expect(await wordsOf(words.boundTo(await queryable.snapshot()))).toEqual(["a", "b", "c"]);
    givenLinks.length = 0;
    const otherWords = words.boundTo(await other.snapshot());
    expect(await wordsOf(otherWords)).toEqual(["a", "b", "c"]);
    expect(await failuresOf(otherWords)).toEqual([{ input: wordless.link, error: "no words" }]);
    expect(givenLinks).toContain(first.link);
  });
});
