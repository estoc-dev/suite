import { describe, expect, it, onTestFinished } from "vitest";
import { SqliteBackend } from "../src/index.ts";
import type { SqliteDatabases } from "../src/sqlite-backend.ts";
import { blobsOf, describeBackend, input, keep, mapping, rowsGiven, stepsOf } from "./backend.ts";
import { memoryDatabases } from "./databases.ts";

describeBackend("a SqliteBackend in memory", async () => {
  const backend = new SqliteBackend(memoryDatabases());
  onTestFinished(() => backend.close());
  return backend;
});

describe("a SqliteBackend that is closed", () => {
  it("rejects every call", async () => {
    const backend = new SqliteBackend(memoryDatabases());
    backend.close();
    await expect(backend.get(input)).rejects.toThrow();
    await expect(backend.has(input)).rejects.toThrow();
    await expect(backend.put(blobsOf("one"))).rejects.toThrow();
    await expect(backend.blobCount()).rejects.toThrow();
    await expect(backend.keptObjectAt(input)).rejects.toThrow();
    await expect(backend.inputsLackingOutcome(stepsOf(mapping, input))).rejects.toThrow();
    await expect(backend.linksOf({ of: "blobs", blobCount: 1 })).rejects.toThrow();
    await expect(backend.objectsOf({ of: "outcomeRows", steps: stepsOf(mapping, input) })).rejects.toThrow();
    await expect(keep(backend, mapping, input, rowsGiven())).rejects.toThrow();
    await expect(backend.keepObjects(blobsOf("one"))).rejects.toThrow();
  });
});

function failingToCommit(databases: SqliteDatabases, failure: Error): SqliteDatabases {
  return {
    ...databases,
    open() {
      const connection = databases.open();
      return {
        run(statement, values) {
          if (statement === "COMMIT") throw failure;
          return connection.run(statement, values);
        },
        get isInTransaction() {
          return connection.isInTransaction;
        },
        close: () => connection.close(),
      };
    },
  };
}

/** why: asked from a microtask that queues itself again, so that it is asked between any two turns of whatever else waits. */
function answersInEachTurn<T>(turnCount: number, ask: () => Promise<T>): Promise<T[]> {
  const { promise, resolve } = Promise.withResolvers<T[]>();
  const answers: Promise<T>[] = [];
  const askAgain = () => {
    answers.push(ask());
    if (answers.length < turnCount) queueMicrotask(askAgain);
    else resolve(Promise.all(answers));
  };
  askAgain();
  return promise;
}

describe("a SqliteBackend that fails to commit a put", () => {
  it("gives none of its blobs to what asks before the put has failed", async () => {
    const failure = new Error("the disk is full");
    const backend = new SqliteBackend(failingToCommit(memoryDatabases(), failure));
    onTestFinished(() => backend.close());
    const blobs = blobsOf("one", "two");
    const put = expect(backend.put(blobs)).rejects.toBe(failure);
    const blobCounts = await answersInEachTurn(32, () => backend.blobCount());
    await put;
    expect(new Set(blobCounts)).toEqual(new Set([0]));
    for (const link of blobs.keys()) expect(await backend.has(link)).toBe(false);
  });
});
