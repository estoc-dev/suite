import { type DataObject, encodeObject, Reference } from "@estoc/object";
import { bytes, link, schema, string, type UnixMilliseconds, unixMilliseconds } from "@estoc/schema";

/** must: a writer draws `nonce` at random for each note, as it tells apart two written at one `at`. */
export const noteSchema = schema("Note", { at: unixMilliseconds(), nonce: bytes() });

export type NoteObject = DataObject<typeof noteSchema>;

export const noteVersionSchema = schema("Note Version", {
  note: link<NoteObject>(),
  text: string(),
  at: unixMilliseconds(),
});

export type NoteVersionObject = DataObject<typeof noteVersionSchema>;

export function noteVersionOf(note: NoteObject, text: string, at: UnixMilliseconds): NoteVersionObject {
  return encodeObject(noteVersionSchema, { note: Reference.fromBlob(note), text, at });
}
