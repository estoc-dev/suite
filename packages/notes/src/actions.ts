import { DataObject, encodeObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { type NoteObject, type NoteVersionObject, noteSchema, noteVersionOf } from "./schema.ts";

export const writeNote = actionOver(
  schema("Write Note", { text: string() }),
  schema("Written Note", { note: link<NoteObject>() }),
  async ({ data: { text } }, _, clock) => {
    const at = clock();
    const note = encodeObject(noteSchema, { at, nonce: crypto.getRandomValues(new Uint8Array(16)) });
    return { result: { note }, roots: [note, noteVersionOf(note, text, at)] };
  },
);

export const reviseNote = actionOver(
  schema("Revise Note", { note: link<NoteObject>(), text: string() }),
  schema("Revised Note", { version: link<NoteVersionObject>() }),
  async (request, _, clock) => {
    const { note, text } = request.data;
    const revisedNote = new DataObject(await request.readLinkedObject(note.link), noteSchema);
    const version = noteVersionOf(revisedNote, text, clock());
    return { result: { version }, roots: [version] };
  },
).taking("note", noteSchema);
