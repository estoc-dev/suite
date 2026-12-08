import { describe, expect, it } from "vitest";
import { openOriginDirectory } from "../../src/wasm.ts";

describe("openOriginDirectory", () => {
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
  ])("rejects %j as the path of a directory", async (path) => {
    await expect(openOriginDirectory({ fileSystem: "opfs-sahpool", path }, () => {})).rejects.toThrow(
      "is not a path of names",
    );
  });
});

describe("the databases of a directory of an origin", () => {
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
  ])("give none named %j", async (name) => {
    await expect(
      openOriginDirectory({ fileSystem: "opfs", path: "/files" }, (databases) => databases.databaseNamed(name)),
    ).rejects.toThrow("is not a name of");
  });
});
