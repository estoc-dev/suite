import { type DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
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

export function noteVersionOf(note: Link<NoteObject>, text: string, at: UnixMilliseconds): NoteVersionObject {
  return encodeObject(noteVersionSchema, { note: new LinkValue(note), text, at });
}
