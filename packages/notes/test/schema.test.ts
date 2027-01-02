import { DataObject } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { composeNote, noteSchema } from "../src/index.ts";

describe("composeNote", () => {
  it("gives a Note Version that holds the text, of a Note that it brings along, both at the time given", async () => {
    const version = composeNote("milk", 1000);
    expect(version.data).toMatchObject({ text: "milk", at: 1000 });
    const note = new DataObject(await version.readLinkedObject(version.data.note.link), noteSchema);
    expect(note.data.at).toBe(1000);
  });

  it("gives a version of another note for the same text at the same time", () => {
    expect(composeNote("milk", 1000).data.note).not.toEqual(composeNote("milk", 1000).data.note);
  });
});
