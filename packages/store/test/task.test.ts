import { encodeObject, LinkValue, linkOf, readObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  joinedBatch,
  recordedWrittenObjects,
  SqliteBackend,
  Store,
  type Task,
  Tasks,
  writtenObjectsOf,
} from "../src/index.ts";
import { memoryDatabases } from "./databases.ts";
import { functionsMade, indexOverObjects } from "./objects.ts";

const noteSchema = schema("Note", { text: string() });

const listedSchema = schema("Listed", { text: string(), note: link() });

const listedNotes = indexOverObjects(
  recordedWrittenObjects.linksAt("object"),
  noteSchema,
  listedSchema,
  ({ link, data }) => [{ text: data.text, note: new LinkValue(link) }],
);

async function textsOfNotesListedIn(task: Task): Promise<string[]> {
  const texts: string[] = [];
  for await (const { data } of listedNotes.boundTo(task.snapshot).orderedBy("text")) {
    texts.push((await readObject(task, data.note.link, noteSchema)).data.text);
  }
  return texts;
}

const newStore = () => new Store(new SqliteBackend(memoryDatabases()), functionsMade());

const ticking = (start: number) => {
  let at = start;
  return () => at++;
};

const note = (text: string) => encodeObject(noteSchema, { text });

async function record(store: Store, text: string, at: number): Promise<void> {
  const { link, bytes } = note(text);
  await store.commit({ roots: [link], blobs: [bytes, ...noteSchema.blobs] });
  await store.commit(writtenObjectsOf([link], at));
}

describe("a task", () => {
  it("keeps one reading of the clock, however often its time is read", async () => {
    const clock = ticking(1000);
    const times = await new Tasks(newStore(), clock).run(async (task) => [task.at, task.at]);
    expect(times).toEqual([1000, 1000]);
    expect(clock()).toBe(1001);
  });

  it("gives the rows of what the store held when it began, with the objects they name", async () => {
    const store = newStore();
    await record(store, "soup", 1);
    await new Tasks(store, ticking(1000)).run(async (task) => {
      await record(store, "salad", task.at);
      expect(await textsOfNotesListedIn(task)).toEqual(["soup"]);
      expect(await listedNotes.boundTo(task.snapshot).memberCount()).toBe(1);
    });
  });

  it("gives by link the blobs the store held when it began, and none that the store came to hold since", async () => {
    const store = newStore();
    const [soup, salad] = [note("soup"), note("salad")];
    await store.commit({ roots: [soup.link], blobs: [soup.bytes, ...noteSchema.blobs] });
    await new Tasks(store, ticking(1000)).run(async (task) => {
      await store.commit({ roots: [salad.link], blobs: [salad.bytes] });
      expect(await task.get(soup.link)).toEqual(soup.bytes);
      expect(await task.get(salad.link)).toBeUndefined();
      expect(await store.get(salad.link)).toEqual(salad.bytes);
    });
  });

  it("gives the closure of what the store held when it began, and none of what the store came to hold since", async () => {
    const store = newStore();
    const [soup, salad] = [note("soup"), note("salad")];
    await store.commit({ roots: [soup.link], blobs: [soup.bytes, ...noteSchema.blobs] });
    await new Tasks(store, ticking(1000)).run(async (task) => {
      await store.commit({ roots: [salad.link], blobs: [salad.bytes] });
      expect([...(await task.closure(soup.link)).keys()].sort()).toEqual(
        [soup.link, ...noteSchema.blobs.map((bytes) => linkOf(bytes))].sort(),
      );
      await expect(task.closure(salad.link)).rejects.toThrow(`the snapshot of the task does not hold ${salad.link}`);
    });
  });

  it("commits to the store, and reads none of it", async () => {
    const store = newStore();
    const soup = note("soup");
    await new Tasks(store, ticking(1000)).run(async (task) => {
      await task.commit(
        joinedBatch(
          { roots: [soup.link], blobs: [soup.bytes, ...noteSchema.blobs] },
          writtenObjectsOf([soup.link], task.at),
        ),
      );
      expect(await store.get(soup.link)).toEqual(soup.bytes);
      expect(await task.get(soup.link)).toBeUndefined();
      expect(await textsOfNotesListedIn(task)).toEqual([]);
    });
  });

  it("is followed by one that reads what was written during it, at a later time", async () => {
    const store = newStore();
    const tasks = new Tasks(store, ticking(1000));
    const soup = note("soup");
    await tasks.run(async (task) => {
      await task.commit({ roots: [soup.link], blobs: [soup.bytes, ...noteSchema.blobs] });
      await task.commit(writtenObjectsOf([soup.link], task.at));
    });
    await tasks.run(async (next) => {
      expect(await textsOfNotesListedIn(next)).toEqual(["soup"]);
      expect(await next.get(soup.link)).toEqual(soup.bytes);
      expect(next.at).toBe(1001);
    });
  });

  it("is another than the one it is run inside", async () => {
    const store = newStore();
    const tasks = new Tasks(store, ticking(1000));
    await tasks.run(async (task) => {
      await record(store, "soup", task.at);
      const inner = await tasks.run(async (inner) => ({ at: inner.at, texts: await textsOfNotesListedIn(inner) }));
      expect(inner).toEqual({ at: 1001, texts: ["soup"] });
      expect(await textsOfNotesListedIn(task)).toEqual([]);
    });
  });
});
