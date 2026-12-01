import { blobsOf, encodeObject, type Link, LinkValue } from "@estoc/object";
import { type Store, view } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { currentNotesView, type NoteVersionObject, notes, noteVersionSchema, noteVersions } from "../src/index.ts";
import { newStore, noteAt, record, revise, write } from "./store.ts";

async function currentVersions(store: Store): Promise<Link<NoteVersionObject>[]> {
  const versions: Link<NoteVersionObject>[] = [];
  for await (const { link } of (await view(store, currentNotesView)).versions()) versions.push(link);
  return versions.sort();
}

describe("the notes of a store", () => {
  it("are the Notes it recorded, and not one it only holds", async () => {
    const store = newStore();
    const note = await write(store, "milk", 1000);
    const heldNote = noteAt(5);
    await store.write({ roots: [heldNote.link], blobs: blobsOf(heldNote) });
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
    const latestGroceries = await revise(store, groceries, "milk, eggs, flour", 3000);
    const firstCalls = encodeObject(noteVersionSchema, { note: new LinkValue(calls), text: "call Bob", at: 1500 });
    expect(await currentVersions(store)).toEqual([latestGroceries, firstCalls.link].sort());
  });

  it("give the version with the latest time where one with an earlier time was recorded after it", async () => {
    const store = newStore();
    const note = await write(store, "milk", 1000);
    const latest = await revise(store, note, "milk, eggs", 3000);
    await revise(store, note, "milk, flour", 2000);
    const current = await (await view(store, currentNotesView)).versionOf(note);
    expect(current?.link).toBe(latest);
    expect(await currentVersions(store)).toEqual([latest]);
  });

  it("give the version whose link comes last of two at one time, in whichever order they were recorded", async () => {
    const note = noteAt(1000);
    for (const texts of [
      ["milk, eggs", "milk, flour"],
      ["milk, flour", "milk, eggs"],
    ]) {
      const store = newStore();
      await record(store, note);
      const versions: Link<NoteVersionObject>[] = [];
      for (const text of texts) versions.push(await revise(store, note.link, text, 2000));
      const last = versions.sort().at(-1);
      expect((await (await view(store, currentNotesView)).versionOf(note.link))?.link).toBe(last);
      expect(await currentVersions(store)).toEqual([last]);
    }
  });

  it("give each of two notes written with one text at one time its own version", async () => {
    const store = newStore();
    const first = await write(store, "milk", 1000);
    const second = await write(store, "milk", 1000);
    await revise(store, second, "milk, eggs", 2000);
    const current = await view(store, currentNotesView);
    expect((await current.versionOf(first))?.data.text).toBe("milk");
    expect((await current.versionOf(second))?.data.text).toBe("milk, eggs");
    expect(await currentVersions(store)).toHaveLength(2);
  });

  it("give no version of a note that none was recorded of", async () => {
    const store = newStore();
    await write(store, "milk", 1000);
    expect(await (await view(store, currentNotesView)).versionOf(noteAt(5).link)).toBeUndefined();
  });

  it("take in a version recorded after they were viewed only when viewed again", async () => {
    const store = newStore();
    const note = await write(store, "milk", 1000);
    const earlierView = await view(store, currentNotesView);
    await revise(store, note, "milk, eggs", 2000);
    expect((await earlierView.versionOf(note))?.data.text).toBe("milk");
    expect((await (await view(store, currentNotesView)).versionOf(note))?.data.text).toBe("milk, eggs");
  });
});
