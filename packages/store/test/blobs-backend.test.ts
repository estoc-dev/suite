import { decodeBlob } from "@estoc/object";
import { describe, expect, it, onTestFinished } from "vitest";
import { BlobsBackend } from "../src/index.ts";
import { describeBlobsBackend, pointersTo, putRoots } from "./blobs-backend.ts";
import { memoryDatabase } from "./databases.ts";

describeBlobsBackend("a backend of blobs in memory", async () => {
  const backend = new BlobsBackend(memoryDatabase());
  onTestFinished(() => backend.close());
  return backend;
});

describe("a backend of blobs that is closed", () => {
  it("rejects reads and puts", async () => {
    const backend = new BlobsBackend(memoryDatabase());
    backend.close();
    const link = decodeBlob(new TextEncoder().encode("input")).link;
    await expect(backend.get(link)).rejects.toThrow();
    await expect(backend.has(link)).rejects.toThrow();
    await expect(backend.hasAtRevision(1, link)).rejects.toThrow();
    await expect(putRoots(backend, pointersTo("one"))).rejects.toThrow();
    await expect(backend.revision()).rejects.toThrow();
  });
});
