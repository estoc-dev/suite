import { encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import { perform, recordedStatements, type Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { noteSchema, noteVersionSchema, reviseNote, writeNote } from "../src/index.ts";
import { newStore, tasksAt, write } from "./store.ts";

const recordsOf = async (store: Store): Promise<Link<unknown>[]> =>
  recordedStatements.boundTo(await store.snapshot()).members();

describe("Write Note", () => {
  it("records a Note and a Note Version of it that holds the text, both at the time of its task", async () => {
    const store = newStore();
    const { result, commits } = await perform(tasksAt(store, 1000), writeNote, { text: "milk" });
    const note = await readObject(store, result.data.note.link, noteSchema);
    expect(note.data.at).toBe(1000);
    const version = encodeObject(noteVersionSchema, { note: new LinkValue(note.link), text: "milk", at: 1000 });
    expect(commits).toEqual([note.link, version.link]);
    expect(await recordsOf(store)).toEqual(commits);
  });

  it("gives another note for the same text at the same time", async () => {
    const store = newStore();
    expect(await write(store, "milk", 1000)).not.toBe(await write(store, "milk", 1000));
  });
});

describe("Revise Note", () => {
  it("records a Note Version of the note that holds the text, at the time of its task, and nothing else", async () => {
    const store = newStore();
    const note = await write(store, "milk", 1000);
    const request = { note: new LinkValue(note), text: "milk, eggs" };
    const { result, commits } = await perform(tasksAt(store, 2000), reviseNote, request);
    const version = await readObject(store, result.data.version.link, noteVersionSchema);
    expect(version.data).toEqual({ note: new LinkValue(note), text: "milk, eggs", at: 2000 });
    expect(commits).toEqual([version.link]);
    expect(await recordsOf(store)).toHaveLength(3);
  });

  it("fails for a link to what is no Note, and records nothing", async () => {
    const store = newStore();
    const version = encodeObject(noteVersionSchema, {
      note: new LinkValue(await write(store, "milk", 1000)),
      text: "milk",
      at: 1000,
    });
    const records = await recordsOf(store);
    const request = { note: new LinkValue(version.link as Link<never>), text: "eggs" };
    await expect(perform(tasksAt(store, 2000), reviseNote, request)).rejects.toThrow();
    expect(await recordsOf(store)).toEqual(records);
  });
});
