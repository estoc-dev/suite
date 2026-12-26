import { encodeObject, type Link, Reference } from "@estoc/object";
import { ascending, type Queryable, QueryableSnapshot } from "@estoc/query";
import { describe, expect, it } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import { wrappedStoreOf } from "../../record/test/stores.ts";
import {
  currentNoteVersions,
  type NoteObject,
  type NoteVersionObject,
  notes,
  noteVersionSchema,
  noteVersions,
} from "../src/index.ts";
import { newQueryable, noteAt, record, revise, write } from "./store.ts";

const snapshotOf = async (queryable: Queryable) => new QueryableSnapshot(queryable, await queryable.store.snapshot());

const currentVersions = async (queryable: Queryable): Promise<Link<NoteVersionObject>[]> =>
  (await readRows(await snapshotOf(queryable), currentNoteVersions)).map(({ link }) => link).sort();

async function currentVersionOf(
  snapshot: QueryableSnapshot,
  note: Link<NoteObject>,
): Promise<NoteVersionObject | undefined> {
  const [version] = await readRows(snapshot, currentNoteVersions.rowsWhere("note", note));
  return version;
}

describe("the notes of a store", () => {
  it("are the Notes it recorded, and not one it only holds", async () => {
    const queryable = newQueryable();
    const note = await write(queryable, "milk", 1000);
    const heldNote = noteAt(5);
    await wrappedStoreOf(queryable.store).commit({ roots: [heldNote] });
    expect((await readRows(await snapshotOf(queryable), notes)).map(({ link }) => link)).toEqual([note.link]);
  });
});

describe("the versions of a note", () => {
  it("are every Note Version recorded of it, and none of another note", async () => {
    const queryable = newQueryable();
    const note = await write(queryable, "milk", 1000);
    await write(queryable, "call Bob", 1500);
    await revise(queryable, note, "milk, eggs", 2000);
    const versions = noteVersions.rowsWhere("note", note.link);
    const texts: string[] = [];
    for (const { data } of await (await snapshotOf(queryable)).rowsInOrderOf(versions.orderedBy(ascending("at"))))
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
    const firstCalls = encodeObject(noteVersionSchema, { note: Reference.fromBlob(calls), text: "call Bob", at: 1500 });
    const latestVersions = [latestGroceries, firstCalls.link].sort();
    expect(await currentVersions(queryable)).toEqual(latestVersions);
    const objectRows = await readRows(await snapshotOf(queryable), currentNoteVersions.objectRows());
    expect(objectRows.map(({ data }) => data.object.link).sort()).toEqual(latestVersions);
  });

  it("give the version with the latest time where one with an earlier time was recorded after it", async () => {
    const queryable = newQueryable();
    const note = await write(queryable, "milk", 1000);
    const latest = await revise(queryable, note, "milk, eggs", 3000);
    await revise(queryable, note, "milk, flour", 2000);
    const current = await currentVersionOf(await snapshotOf(queryable), note.link);
    expect(current?.link).toBe(latest);
    expect(await currentVersions(queryable)).toEqual([latest]);
  });

  it("give the version whose text comes first of two at one time, in whichever order they were recorded", async () => {
    const note = noteAt(1000);
    for (const texts of [
      ["milk, eggs", "milk, flour"],
      ["milk, flour", "milk, eggs"],
    ]) {
      const queryable = newQueryable();
      await record(queryable, note);
      for (const text of texts) await revise(queryable, note, text, 2000);
      expect((await currentVersionOf(await snapshotOf(queryable), note.link))?.data.text).toBe("milk, eggs");
      expect(await currentVersions(queryable)).toHaveLength(1);
    }
  });

  it("give each of two notes written with one text at one time its own version", async () => {
    const queryable = newQueryable();
    const first = await write(queryable, "milk", 1000);
    const second = await write(queryable, "milk", 1000);
    await revise(queryable, second, "milk, eggs", 2000);
    const current = await snapshotOf(queryable);
    expect((await currentVersionOf(current, first.link))?.data.text).toBe("milk");
    expect((await currentVersionOf(current, second.link))?.data.text).toBe("milk, eggs");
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
    expect((await currentVersionOf(earlier, note.link))?.data.text).toBe("milk");
    expect((await currentVersionOf(await snapshotOf(queryable), note.link))?.data.text).toBe("milk, eggs");
  });
});
