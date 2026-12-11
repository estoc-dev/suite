import type { CollectionQueryable } from "@estoc/collection";
import { recordedStatements } from "@estoc/collection";
import { encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import { perform } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { noteSchema, noteVersionSchema, reviseNote, writeNote } from "../src/index.ts";
import { newQueryable, tasksAt, write } from "./store.ts";

const recordsOf = async (queryable: CollectionQueryable): Promise<Link<unknown>[]> =>
  queryable.sourceAt(await queryable.store.snapshot()).membersOf(recordedStatements);

describe("Write Note", () => {
  it("records a Note and a Note Version of it that holds the text, both at the time of its task", async () => {
    const queryable = newQueryable();
    const { result, commits } = await perform(tasksAt(queryable, 1000), writeNote, { text: "milk" });
    const note = await readObject(queryable.store, result.data.note.link, noteSchema);
    expect(note.data.at).toBe(1000);
    const version = encodeObject(noteVersionSchema, { note: new LinkValue(note.link), text: "milk", at: 1000 });
    expect(commits).toEqual([note.link, version.link]);
    expect(await recordsOf(queryable)).toEqual(commits);
  });

  it("gives another note for the same text at the same time", async () => {
    const queryable = newQueryable();
    expect(await write(queryable, "milk", 1000)).not.toBe(await write(queryable, "milk", 1000));
  });
});

describe("Revise Note", () => {
  it("records a Note Version of the note that holds the text, at the time of its task, and nothing else", async () => {
    const queryable = newQueryable();
    const note = await write(queryable, "milk", 1000);
    const request = { note: new LinkValue(note), text: "milk, eggs" };
    const { result, commits } = await perform(tasksAt(queryable, 2000), reviseNote, request);
    const version = await readObject(queryable.store, result.data.version.link, noteVersionSchema);
    expect(version.data).toEqual({ note: new LinkValue(note), text: "milk, eggs", at: 2000 });
    expect(commits).toEqual([version.link]);
    expect(await recordsOf(queryable)).toHaveLength(3);
  });

  it("fails for a link to what is no Note, and records nothing", async () => {
    const queryable = newQueryable();
    const version = encodeObject(noteVersionSchema, {
      note: new LinkValue(await write(queryable, "milk", 1000)),
      text: "milk",
      at: 1000,
    });
    const records = await recordsOf(queryable);
    const request = { note: new LinkValue(version.link as Link<never>), text: "eggs" };
    await expect(perform(tasksAt(queryable, 2000), reviseNote, request)).rejects.toThrow();
    expect(await recordsOf(queryable)).toEqual(records);
  });
});
