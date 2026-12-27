import { type Blob, DataObject, DecodedObject, encodeObject, Reference, type Scope, TaggedObject } from "@estoc/object";
import { ascending, type Queryable } from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend, RefusedBatch } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it } from "vitest";
import { functionsMade, rowsOverObjects } from "../../query/test/functions.ts";
import { heldLinksIn } from "../../query/test/links-read.ts";
import { statementLinksIn } from "../../record/test/statements-read.ts";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { type Reading, recordedWrittenObjects, type Task, Tasks, writtenObjectsOf } from "../src/index.ts";

const noBlobs: Scope = { get: async () => undefined };

const noteSchema = schema("Note", { text: string() });

const listedSchema = schema("Listed", { text: string(), note: link() });

const listedNotes = rowsOverObjects(
  recordedWrittenObjects.blobsLinkedAt("object"),
  noteSchema,
  listedSchema,
  (note) => [{ text: note.data.text, note: Reference.fromBlob(note) }],
);

async function textsOfNotesListedIn(reading: Reading): Promise<string[]> {
  const texts: string[] = [];
  for (const { data } of await reading.rowsInOrderOf(listedNotes.orderedBy(ascending("text")))) {
    texts.push(new DataObject(await reading.readObject(data.note.link), noteSchema).data.text);
  }
  return texts;
}

const newQueryable = () =>
  new TableQueryable(newRecordStore(new BlobsBackend(memoryDatabase())), memoryDatabase(), functionsMade());

const tickingClock = (start: number) => {
  let at = start;
  return () => at++;
};

const note = (text: string) => encodeObject(noteSchema, { text });
const noteReadingNothing = (text: string) => new TaggedObject(new DecodedObject(note(text).bytes), noBlobs);

const taskWritingNote = (text: string): Task<ReturnType<typeof note>> => ({
  async outcomeAt({ at }) {
    const writtenNote = note(text);
    return {
      output: writtenNote,
      batch: { roots: writtenObjectsOf([writtenNote], at) },
    };
  },
});

async function record(queryable: Queryable, text: string, at: number): Promise<void> {
  const writtenNote = note(text);
  await queryable.store.commit({ roots: writtenObjectsOf([writtenNote], at) });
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
    expect(await reading.bind(listedNotes).readRootCount()).toBe(1);
  });

  it("gives by link the blobs the store held when it began, and none that the store came to hold since", async () => {
    const queryable = newQueryable();
    const [soup, salad] = [note("soup"), note("salad")];
    await wrappedStoreOf(queryable.store).commit({ roots: [soup] });
    const reading = await new Tasks(queryable, tickingClock(1000)).reading();
    await wrappedStoreOf(queryable.store).commit({ roots: [salad] });
    expect(await reading.get(soup.link)).toMatchObject({ bytes: soup.bytes });
    expect(await reading.get(salad.link)).toBeUndefined();
    expect(await queryable.store.get(salad.link)).toMatchObject({ bytes: salad.bytes });
  });

  it("reads an object the store held when it began, which reads what it links to of the reading, and none that the store came to hold since", async () => {
    const queryable = newQueryable();
    const [soup, salad] = [note("soup"), note("salad")];
    await wrappedStoreOf(queryable.store).commit({ roots: [soup] });
    const reading = await new Tasks(queryable, tickingClock(1000)).reading();
    await wrappedStoreOf(queryable.store).commit({ roots: [salad] });
    const readSoup = await reading.readObject(soup.link);
    expect(readSoup).toMatchObject({ bytes: soup.bytes });
    expect(await readSoup.readLinkedBlob(noteSchema.link)).toMatchObject({ bytes: noteSchema.bytes });
    await expect(reading.readObject(salad.link)).rejects.toThrow(`no blob is given for ${salad.link}`);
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
      outcomeAt: async () => ({ output: "soup", batch: { roots: [noteReadingNothing("soup")] } }),
    });
    await expect(run).rejects.toThrow(RefusedBatch);
    expect(toldRevisions).toEqual([]);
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
      outcomeAt: async () => ({ output: "soup", batch: { roots: [noteReadingNothing("soup")] } }),
    });
    await expect(run).rejects.toThrow(RefusedBatch);
    expect(await heldLinksIn(queryable)).toEqual([]);
  });

  it("fails where a root of its batch links to a blob that it does not read and its reading lacks, though another batch brings the blob in before its batch is put", async () => {
    const queryable = newQueryable();
    const [read, broughtIn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const run = new Tasks(queryable, tickingClock(1000)).run({
      async outcomeAt() {
        read.resolve();
        await broughtIn.promise;
        return { output: "soup", batch: { roots: [noteReadingNothing("soup")] } };
      },
    });
    await read.promise;
    await wrappedStoreOf(queryable.store).commit({ roots: [note("soup")] });
    broughtIn.resolve();
    await expect(run).rejects.toThrow(RefusedBatch);
    expect(await statementLinksIn(queryable)).toEqual([]);
    const later = new Tasks(queryable, tickingClock(2000));
    await later.run({ outcomeAt: async () => ({ output: "soup", batch: { roots: [noteReadingNothing("soup")] } }) });
    expect(await statementLinksIn(queryable)).toEqual([note("soup").link]);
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
          batch: { roots: outcomes.flatMap(({ batch }) => (batch === undefined ? [] : [...batch.roots])) },
        };
      },
    });
    expect(output).toEqual(["soup", "salad"]);
    expect(await textsOfNotesListedIn(await tasks.reading())).toEqual(["salad", "soup"]);
  });
});
