import { encodeObject, LinkValue, linkOf, readObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  joinedBatch,
  type Reading,
  RefusedBatch,
  recordedWrittenObjects,
  SqliteBackend,
  Store,
  Tasks,
  writtenObjectsOf,
} from "../src/index.ts";
import { memoryDatabases } from "./databases.ts";
import { functionsMade, heldLinksIn, indexOverObjects } from "./objects.ts";

const noteSchema = schema("Note", { text: string() });

const listedSchema = schema("Listed", { text: string(), note: link() });

const listedNotes = indexOverObjects(
  recordedWrittenObjects.linksAt("object"),
  noteSchema,
  listedSchema,
  ({ link, data }) => [{ text: data.text, note: new LinkValue(link) }],
);

async function textsOfNotesListedIn(reading: Reading): Promise<string[]> {
  const texts: string[] = [];
  for await (const { data } of listedNotes.boundTo(reading.snapshot).orderedBy("text")) {
    texts.push((await readObject(reading, data.note.link, noteSchema)).data.text);
  }
  return texts;
}

const newStore = () => new Store(new SqliteBackend(memoryDatabases()), functionsMade());

const ticking = (start: number) => {
  let at = start;
  return () => at++;
};

const note = (text: string) => encodeObject(noteSchema, { text });

async function writeNote(text: string, { at }: Reading) {
  const written = note(text);
  return {
    output: written,
    batch: joinedBatch(
      { roots: [written.link], blobs: [written.bytes, ...noteSchema.blobs] },
      writtenObjectsOf([written.link], at),
    ),
  };
}

async function record(store: Store, text: string, at: number): Promise<void> {
  const { link, bytes } = note(text);
  await store.commit({ roots: [link], blobs: [bytes, ...noteSchema.blobs] });
  await store.commit(writtenObjectsOf([link], at));
}

describe("a reading", () => {
  it("keeps one reading of the clock, however often its time is read", async () => {
    const clock = ticking(1000);
    const reading = await new Tasks(newStore(), clock).reading();
    expect([reading.at, reading.at]).toEqual([1000, 1000]);
    expect(clock()).toBe(1001);
  });

  it("gives the rows of what the store held when it began, with the objects they name", async () => {
    const store = newStore();
    await record(store, "soup", 1);
    const reading = await new Tasks(store, ticking(1000)).reading();
    await record(store, "salad", reading.at);
    expect(await textsOfNotesListedIn(reading)).toEqual(["soup"]);
    expect(await listedNotes.boundTo(reading.snapshot).memberCount()).toBe(1);
  });

  it("gives by link the blobs the store held when it began, and none that the store came to hold since", async () => {
    const store = newStore();
    const [soup, salad] = [note("soup"), note("salad")];
    await store.commit({ roots: [soup.link], blobs: [soup.bytes, ...noteSchema.blobs] });
    const reading = await new Tasks(store, ticking(1000)).reading();
    await store.commit({ roots: [salad.link], blobs: [salad.bytes] });
    expect(await reading.get(soup.link)).toEqual(soup.bytes);
    expect(await reading.get(salad.link)).toBeUndefined();
    expect(await store.get(salad.link)).toEqual(salad.bytes);
  });

  it("gives the closure of what the store held when it began, and none of what the store came to hold since", async () => {
    const store = newStore();
    const [soup, salad] = [note("soup"), note("salad")];
    await store.commit({ roots: [soup.link], blobs: [soup.bytes, ...noteSchema.blobs] });
    const reading = await new Tasks(store, ticking(1000)).reading();
    await store.commit({ roots: [salad.link], blobs: [salad.bytes] });
    expect([...(await reading.closure(soup.link)).keys()].sort()).toEqual(
      [soup.link, ...noteSchema.blobs.map((bytes) => linkOf(bytes))].sort(),
    );
    await expect(reading.closure(salad.link)).rejects.toThrow(
      `the snapshot of the reading does not hold ${salad.link}`,
    );
  });

  it("is followed by one at a later time, which reads what a task proposed between them", async () => {
    const store = newStore();
    const tasks = new Tasks(store, ticking(1000));
    const earlier = await tasks.reading();
    await tasks.run(writeNote, "soup");
    const later = await tasks.reading();
    expect([earlier.at, later.at]).toEqual([1000, 1002]);
    expect(await textsOfNotesListedIn(earlier)).toEqual([]);
    expect(await textsOfNotesListedIn(later)).toEqual(["soup"]);
  });
});

describe("a task", () => {
  it("is given its input, and reads what the store held when it began, at one reading of the clock", async () => {
    const store = newStore();
    await record(store, "soup", 1);
    const clock = ticking(1000);
    const output = await new Tasks(store, clock).run(async (text: string, reading) => {
      await record(store, text, reading.at);
      return { output: { at: [reading.at, reading.at], texts: await textsOfNotesListedIn(reading) } };
    }, "salad");
    expect(output).toEqual({ at: [1000, 1000], texts: ["soup"] });
    expect(clock()).toBe(1001);
  });

  it("has its batch put once it has answered, and gives its output to what ran it", async () => {
    const store = newStore();
    const heldWhileRunning: (Uint8Array | undefined)[] = [];
    const output = await new Tasks(store, ticking(1000)).run(async (text: string, reading) => {
      const proposal = await writeNote(text, reading);
      heldWhileRunning.push(await store.get(proposal.output.link));
      return proposal;
    }, "soup");
    expect(heldWhileRunning).toEqual([undefined]);
    expect(await store.get(output.link)).toEqual(note("soup").bytes);
    expect(await textsOfNotesListedIn(await new Tasks(store, ticking(2000)).reading())).toEqual(["soup"]);
  });

  it("has nothing put when it gives no batch", async () => {
    const store = newStore();
    const output = await new Tasks(store, ticking(1000)).run(async (text: string) => ({ output: text }), "soup");
    expect(output).toBe("soup");
    expect(await heldLinksIn(store)).toEqual([]);
  });

  it("fails as the store refuses its batch, which leaves the store as it was", async () => {
    const store = newStore();
    const run = new Tasks(store, ticking(1000)).run(
      async (text: string) => ({ output: text, batch: { roots: [note(text).link], blobs: [] } }),
      "soup",
    );
    await expect(run).rejects.toThrow(RefusedBatch);
    expect(await heldLinksIn(store)).toEqual([]);
  });

  it("is followed by one that reads what it proposed, at a later time", async () => {
    const store = newStore();
    const tasks = new Tasks(store, ticking(1000));
    const soup = await tasks.run(writeNote, "soup");
    const next = await tasks.run(
      async (_: undefined, reading) => ({
        output: { at: reading.at, texts: await textsOfNotesListedIn(reading), bytes: await reading.get(soup.link) },
      }),
      undefined,
    );
    expect(next).toEqual({ at: 1001, texts: ["soup"], bytes: soup.bytes });
  });

  it("proposes with what another gives it, when it calls that one with its own reading", async () => {
    const store = newStore();
    const tasks = new Tasks(store, ticking(1000));
    const texts = await tasks.run(
      async (texts: readonly string[], reading) => {
        const proposals = await Promise.all(texts.map((text) => writeNote(text, reading)));
        return { output: texts, batch: joinedBatch(...proposals.map(({ batch }) => batch)) };
      },
      ["soup", "salad"],
    );
    expect(texts).toEqual(["soup", "salad"]);
    expect(await textsOfNotesListedIn(await tasks.reading())).toEqual(["salad", "soup"]);
  });
});
