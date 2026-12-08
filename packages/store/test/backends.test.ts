import { describe, expect, it, onTestFinished } from "vitest";
import { BlobsBackend } from "../src/index.ts";
import { OutcomesBackend } from "../src/outcomes-backend.ts";
import { blobsOf, describeBackend, input, keep, mapping, rowsGiven, stepsOf } from "./backend.ts";
import { memoryDatabase } from "./databases.ts";

describeBackend("a pair of backends in memory", async () => {
  const backend = new OutcomesBackend(new BlobsBackend(memoryDatabase()));
  onTestFinished(() => backend.blobs.close());
  return backend;
});

describe("a backend of blobs that has the outcomes of a queryable attached", () => {
  it("refuses to have those of another attached", () => {
    const blobs = new BlobsBackend(memoryDatabase());
    onTestFinished(() => blobs.close());
    new OutcomesBackend(blobs);
    expect(() => new OutcomesBackend(blobs)).toThrow("database kept is already in use");
  });
});

describe("a pair of backends that is closed", () => {
  it("rejects every call", async () => {
    const backend = new OutcomesBackend(new BlobsBackend(memoryDatabase()));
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
