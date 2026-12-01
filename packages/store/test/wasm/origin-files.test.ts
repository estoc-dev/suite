import { describe, expect, it } from "vitest";
import { wasmDatabases } from "../../src/wasm.ts";

describe("wasmDatabases", () => {
  it.each([
    "/files/June notes",
    "/files/notes?of=June",
    "/files/notes#June",
    "/files/../notes",
    "files/notes",
    "/files/筆記",
  ])("rejects %j, which the files of an origin would hold under another name", async (path) => {
    await expect(wasmDatabases({ blobsPath: path, keptOutcomesPath: "/files/outcomes" })).rejects.toThrow(
      "under another name",
    );
    await expect(wasmDatabases({ blobsPath: "/files/blobs", keptOutcomesPath: path })).rejects.toThrow(
      "under another name",
    );
  });
});
