import { describe, expect, it, onTestFinished } from "vitest";
import { BlobsBackend, OutcomesBackend } from "../src/index.ts";
import { blobsOf, describeBackend, input, keep, mapping, rowsGiven, stepsOf } from "./backend.ts";
import { memoryDatabases } from "./databases.ts";

describeBackend("a pair of backends in memory", async () => {
  const backend = new OutcomesBackend(new BlobsBackend(memoryDatabases()));
  onTestFinished(() => backend.blobs.close());
  return backend;
});

describe("a pair of backends that is closed", () => {
  it("rejects every call", async () => {
    const backend = new OutcomesBackend(new BlobsBackend(memoryDatabases()));
    backend.blobs.close();
    await expect(backend.blobs.get(input)).rejects.toThrow();
    await expect(backend.blobs.has(input)).rejects.toThrow();
    await expect(backend.blobs.put(blobsOf("one"))).rejects.toThrow();
    await expect(backend.blobs.blobCount()).rejects.toThrow();
    await expect(backend.keptObjectAt(input)).rejects.toThrow();
    await expect(backend.inputsLackingOutcome(stepsOf(mapping, input))).rejects.toThrow();
    await expect(backend.linksOf({ of: "blobs", blobCount: 1 })).rejects.toThrow();
    await expect(backend.objectsOf({ of: "outcomeRows", steps: stepsOf(mapping, input) })).rejects.toThrow();
    await expect(keep(backend, mapping, input, rowsGiven())).rejects.toThrow();
    await expect(backend.keepObjects(blobsOf("one"))).rejects.toThrow();
  });
});
