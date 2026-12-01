import { blobsOf, encodeObject, type Link, LinkValue } from "@estoc/object";
import { type Store, view } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { currentNotesView, type NoteObject, noteSchema, notes, noteVersions } from "../src/index.ts";
import { newStore, revise, write } from "./store.ts";

async function currentTexts(store: Store): Promise<Map<Link<NoteObject>, string>> {
  const texts = new Map<Link<NoteObject>, string>();
  for await (const { data } of (await view(store, currentNotesView)).versions()) texts.set(data.note.link, data.text);
  return texts;
}

describe("the notes of a store", () => {
  it("are the Notes it recorded, and not one it only holds", async () => {
    const store = newStore();
    const note = await write(store, "milk", 1000);
    const held = encodeObject(noteSchema, { at: 5 });
    await store.write({ roots: [held.link], blobs: blobsOf(held) });
    expect(await notes.boundTo(await store.snapshot()).members()).toEqual([note]);
  });
});

describe("the versions of a note", () => {
  it("are every Note Version recorded of it, and none of another note", async () => {
    const store = newStore();
    const note = await write(store, "milk", 1000);
    await write(store, "call Bob", 1500);
    await revise(store, note, "milk, eggs", 2000);
    const versions = noteVersions.rowsWhere("note", new LinkValue(note)).boundTo(await store.snapshot());
    const texts: string[] = [];
    for await (const { data } of versions.orderedBy("at")) texts.push(data.text);
    expect(texts).toEqual(["milk", "milk, eggs"]);
  });
});

describe("the current notes", () => {
  it("give one version of each note, the one with the latest time", async () => {
    const store = newStore();
    const groceries = await write(store, "milk", 1000);
    const calls = await write(store, "call Bob", 1500);
    await revise(store, groceries, "milk, eggs", 2000);
    await revise(store, groceries, "milk, eggs, flour", 3000);
    expect(await currentTexts(store)).toEqual(
      new Map([
        [groceries, "milk, eggs, flour"],
        [calls, "call Bob"],
      ]),
    );
  });

  it("give the version with the latest time where one with an earlier time was recorded after it", async () => {
    const store = newStore();
    const note = await write(store, "milk", 1000);
    const latest = await revise(store, note, "milk, eggs", 3000);
    await revise(store, note, "milk, flour", 2000);
    const current = await (await view(store, currentNotesView)).versionOf(note);
    expect(current?.link).toBe(latest);
    expect(await currentTexts(store)).toEqual(new Map([[note, "milk, eggs"]]));
  });

  it("give no version of a note that none was recorded of", async () => {
    const store = newStore();
    await write(store, "milk", 1000);
    const other = encodeObject(noteSchema, { at: 5 });
    expect(await (await view(store, currentNotesView)).versionOf(other.link)).toBeUndefined();
  });

  it("take in a version recorded after they were viewed only when viewed again", async () => {
    const store = newStore();
    const note = await write(store, "milk", 1000);
    const viewed = await view(store, currentNotesView);
    await revise(store, note, "milk, eggs", 2000);
    expect((await viewed.versionOf(note))?.data.text).toBe("milk");
    expect((await (await view(store, currentNotesView)).versionOf(note))?.data.text).toBe("milk, eggs");
  });
});
