import { blobsOf, encodeObject, type Link, LinkValue } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/store";
import { type NoteObject, type NoteVersionObject, noteSchema, noteVersionSchema } from "./schema.ts";

interface Environment {
  readonly clock?: () => number;
}

function noteVersionOf(note: Link<NoteObject>, text: string, at: number): NoteVersionObject {
  return encodeObject(noteVersionSchema, { note: new LinkValue(note), text, at });
}

export const writeNote = actionOver(
  schema("Write Note", { text: string() }),
  schema("Written Note", { note: link<NoteObject>() }),
  async ({ text }, store, { clock = Date.now }: Environment) => {
    const at = clock();
    const note = encodeObject(noteSchema, { at, nonce: crypto.getRandomValues(new Uint8Array(16)) });
    const version = noteVersionOf(note.link, text, at);
    await store.record({ statements: [note.link, version.link], blobs: [...blobsOf(note), ...blobsOf(version)] });
    return { note: new LinkValue(note.link) };
  },
);

export const reviseNote = actionOver(
  schema("Revise Note", { note: link<NoteObject>(), text: string() }),
  schema("Revised Note", { version: link<NoteVersionObject>() }),
  async ({ note, text }, store, { clock = Date.now }: Environment) => {
    const version = noteVersionOf(note.link, text, clock());
    await store.record({ statements: [version.link], blobs: blobsOf(version) });
    return { version: new LinkValue(version.link) };
  },
).taking("note", noteSchema);
