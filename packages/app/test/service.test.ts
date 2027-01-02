import { type DataObject, encodeObject } from "@estoc/object";
import { ascending, heldBlobs, roots } from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { recomputableService } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { type App, listedAction, listOf } from "../src/index.ts";
import { appListing, clientOf, note, noteSchema, queryableOfNote, writeLateNote } from "./fixtures.ts";

const copiedTextSchema = schema("Copied Text", { note: link<DataObject<typeof noteSchema>>(), text: string() });

const copiedTexts = roots.rowsOf(copiedTextSchema);
const uncopiedNotes = heldBlobs.rowsOf(noteSchema).subtracting(copiedTexts.blobsLinkedAt("note"));

const copiedTextsList = listOf(copiedTexts, "Copied Texts", [ascending("text")]);

const app: App = appListing(
  [copiedTextsList],
  [listedAction(writeLateNote)],
  [],
  [recomputableService(uncopiedNotes, async (note) => encodeObject(copiedTextSchema, { note, text: note.data.text }))],
);

describe("a page of a runtime whose app lists a service", () => {
  it("reads in the first snapshot the answer to a request that the store held before it was opened, and in the one after an action the answer to what the action wrote", async () => {
    const client = clientOf(await queryableOfNote(), app);
    const readCopiedTexts = async () =>
      (await (await client.snapshot()).pageOf(copiedTextsList, 0)).rows.map(({ data }) => data.text);
    expect(await readCopiedTexts()).toEqual([note.data.text]);
    await client.perform(writeLateNote, {});
    expect(await readCopiedTexts()).toEqual([note.data.text, "written late"]);
  });
});
