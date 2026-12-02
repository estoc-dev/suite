import { type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { bytes, type DataOf, link, schema, string, type UnixMilliseconds, unixMilliseconds } from "@estoc/schema";

/** must: a writer draws `nonce` at random for each note, as it tells apart two written at one `at`. */
export const noteSchema = schema("Note", { at: unixMilliseconds(), nonce: bytes() });

export type NoteData = DataOf<typeof noteSchema>;
export type NoteObject = EncodedObject<NoteData>;

export const noteVersionSchema = schema("Note Version", {
  note: link<NoteObject>(),
  text: string(),
  at: unixMilliseconds(),
});

export type NoteVersionData = DataOf<typeof noteVersionSchema>;
export type NoteVersionObject = EncodedObject<NoteVersionData>;

export function noteVersionOf(note: Link<NoteObject>, text: string, at: UnixMilliseconds): NoteVersionObject {
  return encodeObject(noteVersionSchema, { note: new LinkValue(note), text, at });
}
