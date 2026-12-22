import { describe, expect, it } from "vitest";
import { clearOriginDirectory } from "../../src/origin-directory.ts";
import { openOriginDirectory } from "../../src/wasm.ts";

const pathsOfNoDirectory = [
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
];

describe("clearOriginDirectory", () => {
  it.each(pathsOfNoDirectory)("rejects %j as the path of a directory", async (path) => {
    await expect(clearOriginDirectory(path)).rejects.toThrow("is not a path of names");
  });
});

describe("openOriginDirectory", () => {
  it.each(pathsOfNoDirectory)("rejects %j as the path of a directory", async (path) => {
    await expect(openOriginDirectory(path, [], () => {})).rejects.toThrow("is not a path of names");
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
  ])("rejects %j as the name of a file", async (name) => {
    await expect(openOriginDirectory("/files", ["notes", name], () => {})).rejects.toThrow("is not a name of");
  });
});
