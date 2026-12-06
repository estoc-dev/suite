import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Link } from "@estoc/object";
import { describe, expect, it, onTestFinished } from "vitest";
import { heldBlobs, indexOver, SqliteBackend, Store } from "../../src/index.ts";
import { nodeDatabases } from "../../src/node.ts";
import { failuresOf, functionGiving, functionsMade, indexOverRows } from "../objects.ts";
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
  wordsOfBlobCalling,
} from "../words.ts";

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
    const givenLinks: Link<unknown>[] = [];
    const words = wordsCalling((link) => givenLinks.push(link));
    const [store, laterStore] = [await storeIn(backends[0]), await storeIn(backends[1])];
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
    const words = wordsCalling(() => {});
    const lengths = indexOverRows(words, lengthSchema, ({ data }) => [{ length: data.word.length }]);
    const [store, laterStore] = [await storeIn(backends[0]), await storeIn(backends[1])];
    await wordsOf(words.boundTo(await store.snapshot()));
    const read: number[] = [];
    for await (const { data } of lengths.boundTo(await laterStore.snapshot())) read.push(data.length);
    expect(read).toEqual([1]);
    expect(await failuresOf(lengths.boundTo(await laterStore.snapshot()))).toEqual([]);
  });
});

describe.each([
  { journal: "the journal SQLite keeps unless told otherwise", journalMode: "DELETE", isReadOnly: false },
  { journal: "a write-ahead log, which the store only reads", journalMode: "WAL", isReadOnly: true },
])(
  "a store whose reading of a file of blobs waits for a function, the file with $journal",
  ({ journalMode, isReadOnly }) => {
    it("gives in a snapshot taken meanwhile what another connection has put in the file since", async () => {
      const folder = await mkdtemp(join(tmpdir(), "kept-steps-"));
      const path = join(folder, "blobs.db");
      const settings = new DatabaseSync(path);
      settings.exec(`PRAGMA journal_mode = ${journalMode}`);
      settings.close();
      const [called, waited] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
      const wordsOfBlob = wordsOfBlobCalling(() => {});
      const wordsAfterWaiting = indexOver(
        heldBlobs,
        functionGiving(wordSchema, async function* (blob, reader) {
          called.resolve();
          await waited.promise;
          yield* wordsOfBlob(blob, reader);
        }),
      );
      const words = wordsCalling(() => {});
      const writerBackend = new SqliteBackend(nodeDatabases({ blobsFile: { path } }));
      const writer = new Store(writerBackend, functionsMade());
      await keepIn(writer, first);
      const readerBackend = new SqliteBackend(nodeDatabases({ blobsFile: { path, isReadOnly } }));
      const reader = new Store(readerBackend, functionsMade());
      onTestFinished(async () => {
        waited.resolve();
        for (const backend of [writerBackend, readerBackend]) backend.close();
        await rm(folder, { recursive: true });
      });
      const readAfterWaiting = wordsOf(wordsAfterWaiting.boundTo(await reader.snapshot()));
      await called.promise;
      await keepIn(writer, second);
      expect(await reader.get(second.link)).toEqual(second.bytes);
      expect(await wordsOf(words.boundTo(await reader.snapshot()))).toEqual(["a", "b", "c"]);
      waited.resolve();
      expect(await readAfterWaiting).toEqual(["a"]);
    });
  },
);
