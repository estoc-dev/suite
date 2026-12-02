import { blobsOf, encodeObject, type Link, LinkValue } from "@estoc/object";
import { link, schema, string, type UnixMilliseconds } from "@estoc/schema";
import { actionOver, type Reading, type TaskOutcome } from "@estoc/store";
import { type NoteObject, type NoteVersionObject, noteSchema, noteVersionSchema } from "./schema.ts";

function noteVersionOf(note: Link<NoteObject>, text: string, at: UnixMilliseconds): NoteVersionObject {
  return encodeObject(noteVersionSchema, { note: new LinkValue(note), text, at });
}

async function recordNote(text: string, { at }: Reading): Promise<TaskOutcome<NoteObject>> {
  const note = encodeObject(noteSchema, { at, nonce: crypto.getRandomValues(new Uint8Array(16)) });
  const version = noteVersionOf(note.link, text, at);
  return {
    output: note,
    batch: { statements: [note.link, version.link], blobs: [...blobsOf(note), ...blobsOf(version)] },
  };
}

async function recordNoteVersion(
  { note, text }: { readonly note: Link<NoteObject>; readonly text: string },
  { at }: Reading,
): Promise<TaskOutcome<NoteVersionObject>> {
  const version = noteVersionOf(note, text, at);
  return { output: version, batch: { statements: [version.link], blobs: blobsOf(version) } };
}

export const writeNote = actionOver(
  schema("Write Note", { text: string() }),
  schema("Written Note", { note: link<NoteObject>() }),
  async ({ text }, tasks) => ({ note: new LinkValue((await tasks.run(recordNote, text)).link) }),
);

export const reviseNote = actionOver(
  schema("Revise Note", { note: link<NoteObject>(), text: string() }),
  schema("Revised Note", { version: link<NoteVersionObject>() }),
  async ({ note, text }, tasks) => ({
    version: new LinkValue((await tasks.run(recordNoteVersion, { note: note.link, text })).link),
  }),
).taking("note", noteSchema);
