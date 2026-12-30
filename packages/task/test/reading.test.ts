import { DataObject, encodeObject } from "@estoc/object";
import { ascending, type Queryable } from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it } from "vitest";
import { functionsMade, rowsOverObjects } from "../../query/test/functions.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { type Reading, recordedWrittenObjects, writtenObjectsOf } from "../src/index.ts";
import { readingOf } from "./hosts.ts";

const noteSchema = schema("Note", { text: string() });

const listedSchema = schema("Listed", { text: string(), note: link() });

const listedNotes = rowsOverObjects(
  recordedWrittenObjects.blobsLinkedAt("object"),
  noteSchema,
  listedSchema,
  (note) => [{ text: note.data.text, note }],
);

async function textsOfNotesListedIn(reading: Reading): Promise<string[]> {
  const texts: string[] = [];
  for (const { data } of await reading.rowsInOrderOf(listedNotes.orderedBy(ascending("text")))) {
    texts.push(new DataObject(await reading.readObject(data.note.link), noteSchema).data.text);
  }
  return texts;
}

const newQueryable = () =>
  new TableQueryable(new Store(new BlobsBackend(memoryDatabase())), memoryDatabase(), functionsMade());

const note = (text: string) => encodeObject(noteSchema, { text });

async function record(queryable: Queryable, text: string, at: number): Promise<void> {
  await queryable.store.commit({ roots: writtenObjectsOf([note(text)], at), at });
}

describe("a reading that the host of a store gives", () => {
  it("is named as the head of the store was when it began", async () => {
    const queryable = newQueryable();
    await record(queryable, "soup", 1);
    const reading = await readingOf(queryable);
    const name = await (await queryable.store.readHead()).readName();
    await record(queryable, "salad", 2);
    expect(await reading.readName()).toBe(name);
  });

  it("gives the rows of what the store held when it began, with the objects they name", async () => {
    const queryable = newQueryable();
    await record(queryable, "soup", 1);
    const reading = await readingOf(queryable);
    await record(queryable, "salad", 2);
    expect(await textsOfNotesListedIn(reading)).toEqual(["soup"]);
    expect(await reading.bind(listedNotes).readRootCount()).toBe(1);
  });

  it("gives by link the blobs the store held when it began, and none that the store came to hold since", async () => {
    const queryable = newQueryable();
    const [soup, salad] = [note("soup"), note("salad")];
    await queryable.store.commit({ roots: [soup], at: 0 });
    const reading = await readingOf(queryable);
    await queryable.store.commit({ roots: [salad], at: 0 });
    expect(await reading.get(soup.link)).toMatchObject({ bytes: soup.bytes });
    expect(await reading.get(salad.link)).toBeUndefined();
    expect(await queryable.store.get(salad.link)).toMatchObject({ bytes: salad.bytes });
  });

  it("reads an object the store held when it began, which reads what it links to of the reading, and none that the store came to hold since", async () => {
    const queryable = newQueryable();
    const [soup, salad] = [note("soup"), note("salad")];
    await queryable.store.commit({ roots: [soup], at: 0 });
    const reading = await readingOf(queryable);
    await queryable.store.commit({ roots: [salad], at: 0 });
    const readSoup = await reading.readObject(soup.link);
    expect(readSoup).toMatchObject({ bytes: soup.bytes });
    expect(await readSoup.readLinkedBlob(noteSchema.link)).toMatchObject({ bytes: noteSchema.bytes });
    await expect(reading.readObject(salad.link)).rejects.toThrow(`no blob is given for ${salad.link}`);
  });

  it("is followed by one that reads what was committed between them", async () => {
    const queryable = newQueryable();
    const earlier = await readingOf(queryable);
    await record(queryable, "soup", 1);
    const later = await readingOf(queryable);
    expect(await textsOfNotesListedIn(earlier)).toEqual([]);
    expect(await textsOfNotesListedIn(later)).toEqual(["soup"]);
  });
});
