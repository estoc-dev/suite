import { describe, expect, it } from "vitest";
import { openOriginFiles } from "../../src/wasm.ts";

const files = {
  fileSystem: "opfs-sahpool",
  directory: "/files",
  blobsName: "blobs",
  keptOutcomesName: "kept-outcomes",
} as const;

describe("openOriginFiles", () => {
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
    await expect(openOriginFiles({ ...files, directory }, () => {})).rejects.toThrow("is not a path of names");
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
    await expect(openOriginFiles({ ...files, blobsName: name }, () => {})).rejects.toThrow("is not a name of");
    await expect(openOriginFiles({ ...files, keptOutcomesName: name }, () => {})).rejects.toThrow("is not a name of");
  });
});
