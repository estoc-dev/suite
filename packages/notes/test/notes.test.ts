import type { CollectionQueryable, Source } from "@estoc/collection";
import { blobsOf, encodeObject, type Link, LinkValue } from "@estoc/object";
import { describe, expect, it } from "vitest";
import {
  currentNoteVersions,
  type NoteObject,
  type NoteVersionObject,
  notes,
  noteVersionSchema,
  noteVersions,
} from "../src/index.ts";
import { newQueryable, noteAt, record, revise, write } from "./store.ts";

const snapshotOf = async (queryable: CollectionQueryable) => queryable.sourceAt(await queryable.store.snapshot());

const currentVersions = async (queryable: CollectionQueryable): Promise<Link<NoteVersionObject>[]> =>
  (await (await snapshotOf(queryable)).rowsOf(currentNoteVersions)).map(({ link }) => link).sort();

async function currentVersionOf(snapshot: Source, note: Link<NoteObject>): Promise<NoteVersionObject | undefined> {
  const [version] = await snapshot.rowsOf(currentNoteVersions.rowsWhere("note", new LinkValue(note)));
  return version;
}

describe("the notes of a store", () => {
  it("are the Notes it recorded, and not one it only holds", async () => {
    const queryable = newQueryable();
    const note = await write(queryable, "milk", 1000);
    const heldNote = noteAt(5);
    await queryable.store.commit({ roots: [heldNote.link], blobs: blobsOf(heldNote) });
    expect(await queryable.sourceAt(await queryable.store.snapshot()).membersOf(notes)).toEqual([note]);
  });
});

describe("the versions of a note", () => {
  it("are every Note Version recorded of it, and none of another note", async () => {
    const queryable = newQueryable();
    const note = await write(queryable, "milk", 1000);
    await write(queryable, "call Bob", 1500);
    await revise(queryable, note, "milk, eggs", 2000);
    const versions = noteVersions.rowsWhere("note", new LinkValue(note));
    const texts: string[] = [];
    for (const { data } of await (await snapshotOf(queryable)).rowsInOrderOf(versions.orderedBy("at")))
      texts.push(data.text);
    expect(texts).toEqual(["milk", "milk, eggs"]);
  });
});

describe("the current notes", () => {
  it("give one version of each note, the one with the latest time", async () => {
    const queryable = newQueryable();
    const groceries = await write(queryable, "milk", 1000);
    const calls = await write(queryable, "call Bob", 1500);
    await revise(queryable, groceries, "milk, eggs", 2000);
    const latestGroceries = await revise(queryable, groceries, "milk, eggs, flour", 3000);
    const firstCalls = encodeObject(noteVersionSchema, { note: new LinkValue(calls), text: "call Bob", at: 1500 });
    expect(await currentVersions(queryable)).toEqual([latestGroceries, firstCalls.link].sort());
  });

  it("give the version with the latest time where one with an earlier time was recorded after it", async () => {
    const queryable = newQueryable();
    const note = await write(queryable, "milk", 1000);
    const latest = await revise(queryable, note, "milk, eggs", 3000);
    await revise(queryable, note, "milk, flour", 2000);
    const current = await currentVersionOf(await snapshotOf(queryable), note);
    expect(current?.link).toBe(latest);
    expect(await currentVersions(queryable)).toEqual([latest]);
  });

  it("give the version whose link comes last of two at one time, in whichever order they were recorded", async () => {
    const note = noteAt(1000);
    for (const texts of [
      ["milk, eggs", "milk, flour"],
      ["milk, flour", "milk, eggs"],
    ]) {
      const queryable = newQueryable();
      await record(queryable, note);
      const versions: Link<NoteVersionObject>[] = [];
      for (const text of texts) versions.push(await revise(queryable, note.link, text, 2000));
      const last = versions.sort().at(-1);
      expect((await currentVersionOf(await snapshotOf(queryable), note.link))?.link).toBe(last);
      expect(await currentVersions(queryable)).toEqual([last]);
    }
  });

  it("give each of two notes written with one text at one time its own version", async () => {
    const queryable = newQueryable();
    const first = await write(queryable, "milk", 1000);
    const second = await write(queryable, "milk", 1000);
    await revise(queryable, second, "milk, eggs", 2000);
    const current = await snapshotOf(queryable);
    expect((await currentVersionOf(current, first))?.data.text).toBe("milk");
    expect((await currentVersionOf(current, second))?.data.text).toBe("milk, eggs");
    expect(await currentVersions(queryable)).toHaveLength(2);
  });

  it("give no version of a note that none was recorded of", async () => {
    const queryable = newQueryable();
    await write(queryable, "milk", 1000);
    expect(await currentVersionOf(await snapshotOf(queryable), noteAt(5).link)).toBeUndefined();
  });

  it("take in a version recorded after a snapshot only when read of a later one", async () => {
    const queryable = newQueryable();
    const note = await write(queryable, "milk", 1000);
    const earlier = await snapshotOf(queryable);
    await revise(queryable, note, "milk, eggs", 2000);
    expect((await currentVersionOf(earlier, note))?.data.text).toBe("milk");
    expect((await currentVersionOf(await snapshotOf(queryable), note))?.data.text).toBe("milk, eggs");
  });
});
