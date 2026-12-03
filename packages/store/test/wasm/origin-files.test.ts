import { describe, expect, it } from "vitest";
import { wasmDatabases } from "../../src/wasm.ts";

const files = {
  fileSystem: "opfs-sahpool",
  directory: "/files",
  blobsName: "blobs",
  keptOutcomesName: "kept-outcomes",
} as const;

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
  ])("rejects %j as the directory of the files of a store", async (directory) => {
    await expect(wasmDatabases({ ...files, directory })).rejects.toThrow("is not a path of names");
  });

  it.each([
    "",
    "/notes",
    "June/notes",
    "..",
    "June notes",
    "June%20notes",
    "notes?of=June",
    "notes#June",
    "notes.db",
    "筆記",
  ])("rejects %j as the name of a file of a store", async (name) => {
    await expect(wasmDatabases({ ...files, blobsName: name })).rejects.toThrow("is not a name of");
    await expect(wasmDatabases({ ...files, keptOutcomesName: name })).rejects.toThrow("is not a name of");
  });
});
