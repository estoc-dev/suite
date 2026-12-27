import { DataObject, encodeObject, LinkValue, type SchemaObject } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { statementLinksIn } from "../../record/test/statements-read.ts";
import { noteSchema, noteVersionSchema, reviseNote, writeNote } from "../src/index.ts";
import { newQueryable, tasksAt, write } from "./store.ts";

describe("Write Note", () => {
  it("records a Note and a Note Version of it that holds the text, both at the time of its task", async () => {
    const queryable = newQueryable();
    const { result, commits } = await writeNote.perform(
      tasksAt(queryable, 1000),
      encodeObject(writeNote.requestSchema, { text: "milk" }),
    );
    const note = new DataObject(await (await queryable.store.snapshot()).readObject(result.data.note.link), noteSchema);
    expect(note.data.at).toBe(1000);
    const version = encodeObject(noteVersionSchema, { note, text: "milk", at: 1000 });
    expect(commits).toEqual([note.link, version.link]);
    expect(await statementLinksIn(queryable)).toEqual(commits.toSorted());
  });

  it("gives another note for the same text at the same time", async () => {
    const queryable = newQueryable();
    expect((await write(queryable, "milk", 1000)).link).not.toBe((await write(queryable, "milk", 1000)).link);
  });
});

describe("Revise Note", () => {
  it("records a Note Version of the note that holds the text, at the time of its task, and nothing else", async () => {
    const queryable = newQueryable();
    const note = await write(queryable, "milk", 1000);
    const request = encodeObject(reviseNote.requestSchema, { note, text: "milk, eggs" });
    const { result, commits } = await reviseNote.perform(tasksAt(queryable, 2000), request);
    const version = new DataObject(
      await (await queryable.store.snapshot()).readObject(result.data.version.link),
      noteVersionSchema,
    );
    expect(version.data).toEqual({ note: new LinkValue(note.link), text: "milk, eggs", at: 2000 });
    expect(commits).toEqual([version.link]);
    expect(await statementLinksIn(queryable)).toHaveLength(3);
  });

  it("fails for a link to what is no Note, and records nothing", async () => {
    const queryable = newQueryable();
    const version = encodeObject(noteVersionSchema, {
      note: await write(queryable, "milk", 1000),
      text: "milk",
      at: 1000,
    });
    const records = await statementLinksIn(queryable);
    const { requestSchema } = reviseNote;
    // why: written as an object of any fields, as the compiler refuses a request whose note is no Note.
    const request = new DataObject(
      encodeObject<SchemaObject>(requestSchema, { note: version, text: "eggs" }),
      requestSchema,
    );
    await expect(reviseNote.perform(tasksAt(queryable, 2000), request)).rejects.toThrow(noteSchema.link);
    expect(await statementLinksIn(queryable)).toEqual(records);
  });
});
