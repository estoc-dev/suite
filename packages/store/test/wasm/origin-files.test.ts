import { describe, expect, it } from "vitest";
import { wasmDatabases } from "../../src/wasm.ts";

describe("wasmDatabases", () => {
  it.each([
    "",
    "/",
    "files/notes",
    "/files/notes/",
    "/files//notes",
    "/files/../notes",
    "/files/June notes",
    "/files/June%20notes",
    "/files/notes?of=June",
    "/files/notes#June",
    "/files/notes.db",
    "/files/筆記",
  ])("rejects %j as the path of a file of the origin", async (path) => {
    await expect(wasmDatabases({ blobsPath: path, keptOutcomesPath: "/files/outcomes" })).rejects.toThrow(
      "is not a path of names",
    );
    await expect(wasmDatabases({ blobsPath: "/files/blobs", keptOutcomesPath: path })).rejects.toThrow(
      "is not a path of names",
    );
  });
});
