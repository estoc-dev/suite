import { describe, expect, it, onTestFinished } from "vitest";
import { SqliteBackend } from "../src/index.ts";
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
    await expect(backend.transact((kept) => kept.keptObjectAt(input))).rejects.toThrow();
    await expect(backend.transact((kept) => kept.inputsLackingOutcome(stepsOf(mapping, input)))).rejects.toThrow();
    await expect(backend.transact((kept) => kept.linksOf({ of: "blobs", blobCount: 1 }))).rejects.toThrow();
    await expect(
      backend.transact((kept) => kept.objectsOf({ of: "outcomeRows", steps: stepsOf(mapping, input) })),
    ).rejects.toThrow();
    await expect(keep(backend, mapping, input, rowsGiven())).rejects.toThrow();
    await expect(backend.transact((kept) => kept.keepObjects(blobsOf("one")))).rejects.toThrow();
  });
});
