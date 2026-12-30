import { DataObject, encodeObject, LinkValue } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readRootLinks } from "../../query/test/links-read.ts";
import { noteSchema, noteVersionSchema, reviseNote, writeNote } from "../src/index.ts";
import { hostAt, newQueryable, noteAt, write } from "./store.ts";

describe("Write Note", () => {
  it("records a Note and a Note Version of it that holds the text, both at the time that the clock gives", async () => {
    const queryable = newQueryable();
    const { result, roots } = await hostAt(queryable, 1000).perform(
      writeNote,
      encodeObject(writeNote.requestSchema, { text: "milk" }),
    );
    const commits = roots.map(({ link }) => link);
    const note = new DataObject(await (await queryable.store.readHead()).readObject(result.data.note.link), noteSchema);
    expect(note.data.at).toBe(1000);
    const version = encodeObject(noteVersionSchema, { note, text: "milk", at: 1000 });
    expect(commits).toEqual([note.link, version.link]);
    expect(await readRootLinks(queryable)).toEqual(commits.toSorted());
  });

  it("gives another note for the same text at the same time", async () => {
    const queryable = newQueryable();
    expect((await write(queryable, "milk", 1000)).link).not.toBe((await write(queryable, "milk", 1000)).link);
  });
});

describe("Revise Note", () => {
  it("records a Note Version of the note that holds the text, at the time that the clock gives, and nothing else", async () => {
    const queryable = newQueryable();
    const note = await write(queryable, "milk", 1000);
    const request = encodeObject(reviseNote.requestSchema, { note, text: "milk, eggs" });
    const { result, roots } = await hostAt(queryable, 2000).perform(reviseNote, request);
    const version = new DataObject(
      await (await queryable.store.readHead()).readObject(result.data.version.link),
      noteVersionSchema,
    );
    expect(version.data).toEqual({ note: new LinkValue(note.link), text: "milk, eggs", at: 2000 });
    expect(roots.map(({ link }) => link)).toEqual([version.link]);
    expect(await readRootLinks(queryable)).toHaveLength(3);
  });

  it("records a Note Version of a note that the store does not hold, which it then holds", async () => {
    const queryable = newQueryable();
    const note = noteAt(1000);
    const request = encodeObject(reviseNote.requestSchema, { note, text: "milk" });
    const { roots } = await hostAt(queryable, 2000).perform(reviseNote, request);
    expect(await readRootLinks(queryable)).toEqual(roots.map(({ link }) => link));
    expect(await queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
  });

  it("fails for a link to what is no Note, and records nothing", async () => {
    const queryable = newQueryable();
    const version = encodeObject(noteVersionSchema, {
      note: await write(queryable, "milk", 1000),
      text: "milk",
      at: 1000,
    });
    const rootLinksBefore = await readRootLinks(queryable);
    const request = encodeObjectLinkingAnywhere(reviseNote.requestSchema, { note: version, text: "eggs" });
    await expect(hostAt(queryable, 2000).perform(reviseNote, request)).rejects.toThrow(noteSchema.link);
    expect(await readRootLinks(queryable)).toEqual(rootLinksBefore);
  });
});
