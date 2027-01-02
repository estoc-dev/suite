import { type DataObject, encodeObject } from "@estoc/object";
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

/**
 * why: the note is given only inside its first version, as the two written as a root each would leave a note with no
 * text where the second is not written.
 */
export function composeNote(text: string, at: UnixMilliseconds): NoteVersionObject {
  const note = encodeObject(noteSchema, { at, nonce: crypto.getRandomValues(new Uint8Array(16)) });
  return encodeObject(noteVersionSchema, { note, text, at });
}
