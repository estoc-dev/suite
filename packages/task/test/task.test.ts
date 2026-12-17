import { type Blob, encodeObject, LinkValue, readObject } from "@estoc/object";
import { ascending, type Queryable } from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend, joinedBatch, RefusedBatch, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table";
import { describe, expect, it } from "vitest";
import { functionsMade, rowsOverObjects } from "../../query/test/functions.ts";
import { heldLinksIn } from "../../query/test/links-read.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { type Reading, recordedWrittenObjects, type Task, Tasks, writtenObjectsOf } from "../src/index.ts";

const noteSchema = schema("Note", { text: string() });

const listedSchema = schema("Listed", { text: string(), note: link() });

const listedNotes = rowsOverObjects(
  recordedWrittenObjects.blobsLinkedAt("object"),
  noteSchema,
  listedSchema,
  ({ link, data }) => [{ text: data.text, note: new LinkValue(link) }],
);

async function textsOfNotesListedIn(reading: Reading): Promise<string[]> {
  const texts: string[] = [];
  for (const { data } of await reading.snapshot.rowsInOrderOf(listedNotes.orderedBy(ascending("text")))) {
    texts.push((await readObject(reading, data.note.link, noteSchema)).data.text);
  }
  return texts;
}

const newQueryable = () => new TableQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());

const tickingClock = (start: number) => {
  let at = start;
  return () => at++;
};

const note = (text: string) => encodeObject(noteSchema, { text });

const taskWritingNote = (text: string): Task<ReturnType<typeof note>> => ({
  async outcomeAt({ at }) {
    const writtenNote = note(text);
    return {
      output: writtenNote,
      batch: joinedBatch(
        { roots: [writtenNote.link], blobs: [writtenNote, ...noteSchema.blobs] },
        writtenObjectsOf([writtenNote.link], at),
      ),
    };
  },
});

async function record(queryable: Queryable, text: string, at: number): Promise<void> {
  const writtenNote = note(text);
  await queryable.store.commit({ roots: [writtenNote.link], blobs: [writtenNote, ...noteSchema.blobs] });
  await queryable.store.commit(writtenObjectsOf([writtenNote.link], at));
}

describe("a reading", () => {
  it("keeps one reading of the clock, however often its time is read", async () => {
    const clock = tickingClock(1000);
    const reading = await new Tasks(newQueryable(), clock).reading();
    expect([reading.at, reading.at]).toEqual([1000, 1000]);
    expect(clock()).toBe(1001);
  });

  it("gives the rows of what the store held when it began, with the objects they name", async () => {
    const queryable = newQueryable();
    await record(queryable, "soup", 1);
    const reading = await new Tasks(queryable, tickingClock(1000)).reading();
    await record(queryable, "salad", reading.at);
    expect(await textsOfNotesListedIn(reading)).toEqual(["soup"]);
    expect(await reading.snapshot.rowCountOf(listedNotes)).toBe(1);
  });

  it("gives by link the blobs the store held when it began, and none that the store came to hold since", async () => {
    const queryable = newQueryable();
    const [soup, salad] = [note("soup"), note("salad")];
    await queryable.store.commit({ roots: [soup.link], blobs: [soup, ...noteSchema.blobs] });
    const reading = await new Tasks(queryable, tickingClock(1000)).reading();
    await queryable.store.commit({ roots: [salad.link], blobs: [salad] });
    expect(await reading.get(soup.link)).toMatchObject({ bytes: soup.bytes });
    expect(await reading.get(salad.link)).toBeUndefined();
    expect(await queryable.store.get(salad.link)).toMatchObject({ bytes: salad.bytes });
  });

  it("gives the closure of what the store held when it began, and none of what the store came to hold since", async () => {
    const queryable = newQueryable();
    const [soup, salad] = [note("soup"), note("salad")];
    await queryable.store.commit({ roots: [soup.link], blobs: [soup, ...noteSchema.blobs] });
    const reading = await new Tasks(queryable, tickingClock(1000)).reading();
    await queryable.store.commit({ roots: [salad.link], blobs: [salad] });
    expect([...(await reading.closure(soup.link)).blobs.keys()].sort()).toEqual(
      [soup.link, ...noteSchema.blobs.map((blob) => blob.link)].sort(),
    );
    await expect(reading.closure(salad.link)).rejects.toThrow(`no blob is given for ${salad.link}`);
  });

  it("is followed by one at a later time, which reads what a task proposed between them", async () => {
    const queryable = newQueryable();
    const tasks = new Tasks(queryable, tickingClock(1000));
    const earlier = await tasks.reading();
    await tasks.run(taskWritingNote("soup"));
    const later = await tasks.reading();
    expect([earlier.at, later.at]).toEqual([1000, 1002]);
    expect(await textsOfNotesListedIn(earlier)).toEqual([]);
    expect(await textsOfNotesListedIn(later)).toEqual(["soup"]);
  });
});

describe("a task", () => {
  it("reads what the store held when it began, at one reading of the clock", async () => {
    const queryable = newQueryable();
    await record(queryable, "soup", 1);
    const clock = tickingClock(1000);
    const output = await new Tasks(queryable, clock).run({
      async outcomeAt(reading) {
        await record(queryable, "salad", reading.at);
        return { output: { at: [reading.at, reading.at], texts: await textsOfNotesListedIn(reading) } };
      },
    });
    expect(output).toEqual({ at: [1000, 1000], texts: ["soup"] });
    expect(clock()).toBe(1001);
  });

  it("has its batch put once it has answered, and gives its output to what ran it", async () => {
    const queryable = newQueryable();
    const heldWhileRunning: (Blob | undefined)[] = [];
    const output = await new Tasks(queryable, tickingClock(1000)).run({
      async outcomeAt(reading) {
        const outcome = await taskWritingNote("soup").outcomeAt(reading);
        heldWhileRunning.push(await queryable.store.get(outcome.output.link));
        return outcome;
      },
    });
    expect(heldWhileRunning).toEqual([undefined]);
    expect((await queryable.store.get(output.link))?.bytes).toEqual(note("soup").bytes);
    expect(await textsOfNotesListedIn(await new Tasks(queryable, tickingClock(2000)).reading())).toEqual(["soup"]);
  });

  it("has the revision the store is at told once its batch is put, and nothing told when it gives no batch", async () => {
    const queryable = newQueryable();
    const toldRevisions: number[] = [];
    const tasks = new Tasks(queryable, tickingClock(1000), (revision) => toldRevisions.push(revision));
    await tasks.run({ outcomeAt: async () => ({ output: "soup" }) });
    expect(toldRevisions).toEqual([]);
    await tasks.run(taskWritingNote("soup"));
    expect(toldRevisions).toEqual([(await queryable.store.snapshot()).revision]);
  });

  it("tells no revision as the store refuses its batch", async () => {
    const toldRevisions: number[] = [];
    const tasks = new Tasks(newQueryable(), tickingClock(1000), (revision) => toldRevisions.push(revision));
    const run = tasks.run({
      outcomeAt: async () => ({ output: "soup", batch: { roots: [note("soup").link], blobs: [] } }),
    });
    await expect(run).rejects.toThrow(RefusedBatch);
    expect(toldRevisions).toEqual([]);
  });

  it("is asked again at a later reading where the store took blobs before its batch was put, and gives the output of that one", async () => {
    const queryable = newQueryable();
    const toldRevisions: number[] = [];
    const tasks = new Tasks(queryable, tickingClock(1000), (revision) => toldRevisions.push(revision));
    const readings: { at: number; texts: string[] }[] = [];
    const output = await tasks.run({
      async outcomeAt(reading) {
        const texts = await textsOfNotesListedIn(reading);
        readings.push({ at: reading.at, texts });
        if (readings.length === 1) await record(queryable, "soup", 1);
        const { batch } = await taskWritingNote("salad").outcomeAt(reading);
        return { output: texts, batch };
      },
    });
    expect(readings).toEqual([
      { at: 1000, texts: [] },
      { at: 1001, texts: ["soup"] },
    ]);
    expect(output).toEqual(["soup"]);
    expect(toldRevisions).toEqual([(await queryable.store.snapshot()).revision]);
    expect(await textsOfNotesListedIn(await tasks.reading())).toEqual(["salad", "soup"]);
  });

  it("has nothing put when it gives no batch", async () => {
    const queryable = newQueryable();
    const output = await new Tasks(queryable, tickingClock(1000)).run({ outcomeAt: async () => ({ output: "soup" }) });
    expect(output).toBe("soup");
    expect(await heldLinksIn(queryable)).toEqual([]);
  });

  it("gives what a promise it gives as its output is fulfilled with", async () => {
    const tasks = new Tasks(newQueryable(), tickingClock(1000));
    const run = tasks.run({ outcomeAt: async () => ({ output: Promise.resolve("soup") }) });
    expect(await run.then((output) => output.toUpperCase())).toBe("SOUP");
  });

  it("fails as a promise it gives as its output is rejected, which leaves the store as it was", async () => {
    const queryable = newQueryable();
    const failure = new Error("the soup is not read");
    const run = new Tasks(queryable, tickingClock(1000)).run({
      async outcomeAt(reading) {
        const { batch } = await taskWritingNote("soup").outcomeAt(reading);
        return { output: Promise.reject(failure), batch };
      },
    });
    await expect(run).rejects.toBe(failure);
    expect(await heldLinksIn(queryable)).toEqual([]);
  });

  it("fails as the store refuses its batch, which leaves the store as it was", async () => {
    const queryable = newQueryable();
    const run = new Tasks(queryable, tickingClock(1000)).run({
      outcomeAt: async () => ({ output: "soup", batch: { roots: [note("soup").link], blobs: [] } }),
    });
    await expect(run).rejects.toThrow(RefusedBatch);
    expect(await heldLinksIn(queryable)).toEqual([]);
  });

  it("is followed by one that reads what it proposed, at a later time", async () => {
    const queryable = newQueryable();
    const tasks = new Tasks(queryable, tickingClock(1000));
    const soup = await tasks.run(taskWritingNote("soup"));
    const next = await tasks.run({
      outcomeAt: async (reading) => ({
        output: {
          at: reading.at,
          texts: await textsOfNotesListedIn(reading),
          bytes: (await reading.get(soup.link))?.bytes,
        },
      }),
    });
    expect(next).toEqual({ at: 1001, texts: ["soup"], bytes: soup.bytes });
  });

  it("proposes with what another gives it, when it asks that one for its outcome at its own reading", async () => {
    const queryable = newQueryable();
    const tasks = new Tasks(queryable, tickingClock(1000));
    const texts = ["soup", "salad"];
    const output = await tasks.run({
      async outcomeAt(reading) {
        const outcomes = await Promise.all(texts.map((text) => taskWritingNote(text).outcomeAt(reading)));
        return {
          output: texts,
          batch: joinedBatch(...outcomes.flatMap(({ batch }) => (batch === undefined ? [] : [batch]))),
        };
      },
    });
    expect(output).toEqual(["soup", "salad"]);
    expect(await textsOfNotesListedIn(await tasks.reading())).toEqual(["salad", "soup"]);
  });
});
