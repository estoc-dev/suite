import { blobsOf, encodeObject, type Link, LinkValue } from "@estoc/object";
import { link, schema, string, type UnixMilliseconds } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import { type NoteObject, type NoteVersionObject, noteSchema, noteVersionSchema } from "./schema.ts";

function noteVersionOf(note: Link<NoteObject>, text: string, at: UnixMilliseconds): NoteVersionObject {
  return encodeObject(noteVersionSchema, { note: new LinkValue(note), text, at });
}

export const writeNote = actionOver(
  schema("Write Note", { text: string() }),
  schema("Written Note", { note: link<NoteObject>() }),
  ({ text }, tasks) =>
    tasks.run(async (task) => {
      const note = encodeObject(noteSchema, { at: task.at, nonce: crypto.getRandomValues(new Uint8Array(16)) });
      const version = noteVersionOf(note.link, text, task.at);
      await task.commit({ statements: [note.link, version.link], blobs: [...blobsOf(note), ...blobsOf(version)] });
      return { note: new LinkValue(note.link) };
    }),
);

export const reviseNote = actionOver(
  schema("Revise Note", { note: link<NoteObject>(), text: string() }),
  schema("Revised Note", { version: link<NoteVersionObject>() }),
  ({ note, text }, tasks) =>
    tasks.run(async (task) => {
      const version = noteVersionOf(note.link, text, task.at);
      await task.commit({ statements: [version.link], blobs: blobsOf(version) });
      return { version: new LinkValue(version.link) };
    }),
).taking("note", noteSchema);
