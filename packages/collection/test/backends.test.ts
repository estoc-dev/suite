import { BlobsBackend } from "@estoc/store";
import { describe, expect, it, onTestFinished } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { OutcomesBackend } from "../src/outcomes-backend.ts";
import { blobsOf, describeBackend, input, keep, mapping, pairOn, rowsGiven, stepsOf } from "./backend.ts";

describeBackend("a pair of backends in memory", async () => {
  const backend = pairOn(new BlobsBackend(memoryDatabase()));
  onTestFinished(() => backend.blobs.close());
  return backend;
});

describe("a backend of blobs that has the outcomes of a queryable attached", () => {
  it("refuses to have those of another attached", () => {
    const blobs = new BlobsBackend(memoryDatabase());
    onTestFinished(() => blobs.close());
    new OutcomesBackend(blobs.connection);
    expect(() => new OutcomesBackend(blobs.connection)).toThrow("database kept is already in use");
  });
});

describe("a pair of backends that is closed", () => {
  it("rejects every call", async () => {
    const backend = pairOn(new BlobsBackend(memoryDatabase()));
    backend.blobs.close();
    await expect(backend.outcomes.keptObjectAt(input)).rejects.toThrow();
    await expect(backend.outcomes.inputsLackingOutcome(stepsOf(mapping, input))).rejects.toThrow();
    await expect(backend.outcomes.linksOf({ of: "blobs", blobCount: 1 })).rejects.toThrow();
    await expect(backend.outcomes.objectsOf({ of: "outcomeRows", steps: stepsOf(mapping, input) })).rejects.toThrow();
    await expect(keep(backend, mapping, input, rowsGiven())).rejects.toThrow();
    await expect(backend.outcomes.keepObjects(blobsOf("one"))).rejects.toThrow();
  });
});
