import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Link, readObjectFitting } from "@estoc/object";
import { describe, expect, it, onTestFinished } from "vitest";
import { indexOver, SqliteBackend } from "../../src/index.ts";
import { nodeDatabases } from "../../src/node.ts";
import { failuresOf } from "../objects.ts";
import { lengthSchema, note, storeIn, wordless, wordSchema, wordsCalling, wordsOf } from "../words.ts";

describe("what a store kept of a blob", () => {
  it("is given to another store that keeps to the same file, where the index gave rows, gave none, or failed", async () => {
    const folder = await mkdtemp(join(tmpdir(), "kept-steps-"));
    const keptOutcomesFile = { path: join(folder, "outcomes.db") };
    const backends = [
      new SqliteBackend(nodeDatabases({ keptOutcomesFile })),
      new SqliteBackend(nodeDatabases({ keptOutcomesFile })),
    ] as const;
    onTestFinished(async () => {
      for (const backend of backends) backend.close();
      await rm(folder, { recursive: true });
    });
    const [store, laterStore] = [await storeIn(backends[0]), await storeIn(backends[1])];
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    await wordsOf(words.boundTo(await store.snapshot()));
    expect(givenLinks).toContain(note.link);
    givenLinks.length = 0;
    const laterWords = words.boundTo(await laterStore.snapshot());
    expect(await wordsOf(laterWords)).toEqual(["a", "b", "c"]);
    expect(await failuresOf(laterWords)).toEqual([{ input: wordless.link, error: "no words" }]);
    expect(givenLinks).toEqual([]);
  });

  it("is read by an index over its rows of another store that keeps to the same file, with the schema of the rows", async () => {
    const folder = await mkdtemp(join(tmpdir(), "kept-steps-"));
    const keptOutcomesFile = { path: join(folder, "outcomes.db") };
    const backends = [
      new SqliteBackend(nodeDatabases({ keptOutcomesFile })),
      new SqliteBackend(nodeDatabases({ keptOutcomesFile })),
    ] as const;
    onTestFinished(async () => {
      for (const backend of backends) backend.close();
      await rm(folder, { recursive: true });
    });
    const [store, laterStore] = [await storeIn(backends[0]), await storeIn(backends[1])];
    const words = wordsCalling(() => {});
    await wordsOf(words.boundTo(await store.snapshot()));
    const lengths = indexOver(words, lengthSchema, "lengths", async function* ({ link }, reader) {
      const row = await readObjectFitting(reader, link, wordSchema);
      if (row !== undefined) yield { length: row.data.word.length };
    });
    const read: number[] = [];
    for await (const { data } of lengths.boundTo(await laterStore.snapshot())) read.push(data.length);
    expect(read).toEqual([1]);
    expect(await failuresOf(lengths.boundTo(await laterStore.snapshot()))).toEqual([]);
  });
});
