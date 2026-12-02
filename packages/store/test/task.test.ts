import { encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { recordedWrittenObjects, SqliteBackend, Store, Task, type View, writtenObjectsOf } from "../src/index.ts";
import { memoryDatabases } from "./databases.ts";
import { functionsMade, indexOverObjects } from "./objects.ts";

const noteSchema = schema("Note", { text: string() });

const listedSchema = schema("Listed", { text: string(), note: link() });
type Listed = DataOf<typeof listedSchema>;

const listedNotes = indexOverObjects(
  recordedWrittenObjects.linksAt("object"),
  noteSchema,
  listedSchema,
  ({ link, data }) => [{ text: data.text, note: new LinkValue(link) }],
);

const texts: View<Listed, { all(): Promise<string[]> }> = {
  index: listedNotes,
  read: (rows, reader) => ({
    async all() {
      const notes: Link<unknown>[] = [];
      for await (const { data } of rows.orderedBy("text")) notes.push(data.note.link);
      return Promise.all(notes.map(async (note) => (await readObject(reader, note, noteSchema)).data.text));
    },
  }),
};

const newStore = () => new Store(new SqliteBackend(memoryDatabases()), functionsMade());

const ticking = (start: number) => {
  let at = start;
  return () => at++;
};

async function record(store: Store, text: string, at: number): Promise<void> {
  const note = encodeObject(noteSchema, { text });
  await store.write({ roots: [note.link], blobs: [note.bytes, ...noteSchema.blobs] });
  await store.record(writtenObjectsOf([note.link], at));
}

describe("a task", () => {
  it("keeps one reading of the clock, however often its time is read", async () => {
    const task = await Task.begin(newStore(), ticking(1000));
    expect([task.at, task.at]).toEqual([1000, 1000]);
  });

  it("gives each view the rows of what the store held when it began, with the objects they name", async () => {
    const store = newStore();
    await record(store, "soup", 1);
    const task = await Task.begin(store, ticking(1000));
    await record(store, "salad", task.at);
    expect(await (await task.view(texts)).all()).toEqual(["soup"]);
    expect(await listedNotes.boundTo(task.snapshot).memberCount()).toBe(1);
  });

  it("is followed by one whose views take in what was written during it, at a later time", async () => {
    const [store, clock] = [newStore(), ticking(1000)];
    const task = await Task.begin(store, clock);
    await record(store, "soup", task.at);
    const next = await Task.begin(store, clock);
    expect(await (await next.view(texts)).all()).toEqual(["soup"]);
    expect(next.at).toBe(1001);
  });
});
