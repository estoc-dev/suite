import { encodeObject, type Link, LinkValue, linkOf, readObject } from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { recordedWrittenObjects, SqliteBackend, Store, Tasks, type View, writtenObjectsOf } from "../src/index.ts";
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

const blobAt: View<Listed, (link: Link<unknown>) => Promise<Uint8Array | undefined>> = {
  index: listedNotes,
  read: (_rows, reader) => async (link) => reader.get(link),
};

const newStore = () => new Store(new SqliteBackend(memoryDatabases()), functionsMade());

const ticking = (start: number) => {
  let at = start;
  return () => at++;
};

const note = (text: string) => encodeObject(noteSchema, { text });

async function record(store: Store, text: string, at: number): Promise<void> {
  const { link, bytes } = note(text);
  await store.write({ roots: [link], blobs: [bytes, ...noteSchema.blobs] });
  await store.record(writtenObjectsOf([link], at));
}

describe("a task", () => {
  it("keeps one reading of the clock, however often its time is read", async () => {
    const clock = ticking(1000);
    const times = await new Tasks(newStore(), clock).run(async (task) => [task.at, task.at]);
    expect(times).toEqual([1000, 1000]);
    expect(clock()).toBe(1001);
  });

  it("gives each view the rows of what the store held when it began, with the objects they name", async () => {
    const store = newStore();
    await record(store, "soup", 1);
    await new Tasks(store, ticking(1000)).run(async (task) => {
      await record(store, "salad", task.at);
      expect(await (await task.view(texts)).all()).toEqual(["soup"]);
      expect(await listedNotes.boundTo(task.snapshot).memberCount()).toBe(1);
    });
  });

  it("gives each view a reader of the blobs the store held when it began, whatever link the view is asked for", async () => {
    const store = newStore();
    const tasks = new Tasks(store, ticking(1000));
    const salad = note("salad");
    await tasks.run(async (task) => {
      const read = await task.view(blobAt);
      await store.write({ roots: [salad.link], blobs: [salad.bytes, ...noteSchema.blobs] });
      expect(await read(salad.link)).toBeUndefined();
    });
    const read = await tasks.run((task) => task.view(blobAt));
    expect(await read(salad.link)).toEqual(salad.bytes);
  });

  it("gives by link the blobs the store held when it began, and none that the store came to hold since", async () => {
    const store = newStore();
    const [soup, salad] = [note("soup"), note("salad")];
    await store.write({ roots: [soup.link], blobs: [soup.bytes, ...noteSchema.blobs] });
    await new Tasks(store, ticking(1000)).run(async (task) => {
      await store.write({ roots: [salad.link], blobs: [salad.bytes] });
      expect(await task.get(soup.link)).toEqual(soup.bytes);
      expect(await task.get(salad.link)).toBeUndefined();
      expect(await store.get(salad.link)).toEqual(salad.bytes);
    });
  });

  it("gives the closure of what the store held when it began, and none of what the store came to hold since", async () => {
    const store = newStore();
    const [soup, salad] = [note("soup"), note("salad")];
    await store.write({ roots: [soup.link], blobs: [soup.bytes, ...noteSchema.blobs] });
    await new Tasks(store, ticking(1000)).run(async (task) => {
      await store.write({ roots: [salad.link], blobs: [salad.bytes] });
      expect([...(await task.closure(soup.link)).keys()].sort()).toEqual(
        [soup.link, ...noteSchema.blobs.map((bytes) => linkOf(bytes))].sort(),
      );
      await expect(task.closure(salad.link)).rejects.toThrow(`the snapshot of the task does not hold ${salad.link}`);
    });
  });

  it("writes and records to the store, and reads none of it", async () => {
    const store = newStore();
    const soup = note("soup");
    await new Tasks(store, ticking(1000)).run(async (task) => {
      await task.write({ roots: [soup.link], blobs: [soup.bytes, ...noteSchema.blobs] });
      await task.record(writtenObjectsOf([soup.link], task.at));
      expect(await store.get(soup.link)).toEqual(soup.bytes);
      expect(await task.get(soup.link)).toBeUndefined();
      expect(await (await task.view(texts)).all()).toEqual([]);
    });
  });

  it("is followed by one that reads what was written during it, at a later time", async () => {
    const store = newStore();
    const tasks = new Tasks(store, ticking(1000));
    const soup = note("soup");
    await tasks.run(async (task) => {
      await task.write({ roots: [soup.link], blobs: [soup.bytes, ...noteSchema.blobs] });
      await task.record(writtenObjectsOf([soup.link], task.at));
    });
    await tasks.run(async (next) => {
      expect(await (await next.view(texts)).all()).toEqual(["soup"]);
      expect(await next.get(soup.link)).toEqual(soup.bytes);
      expect(next.at).toBe(1001);
    });
  });

  it("is another than the one it is run inside", async () => {
    const store = newStore();
    const tasks = new Tasks(store, ticking(1000));
    await tasks.run(async (task) => {
      await record(store, "soup", task.at);
      const inner = await tasks.run(async (inner) => ({ at: inner.at, texts: await (await inner.view(texts)).all() }));
      expect(inner).toEqual({ at: 1001, texts: ["soup"] });
      expect(await (await task.view(texts)).all()).toEqual([]);
    });
  });
});
