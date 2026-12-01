import type { EncodedObject } from "@estoc/object";
import { bytes, type DataOf, link, schema, string, unixMilliseconds } from "@estoc/schema";

/**
 * `at` is by the clock of the device that wrote the note. `nonce` is drawn at random for each note,
 * and tells apart two written at one `at`.
 */
export const noteSchema = schema("Note", { at: unixMilliseconds(), nonce: bytes() });

export type NoteData = DataOf<typeof noteSchema>;
export type NoteObject = EncodedObject<NoteData>;

/** `at` is by the clock of the device that wrote the version. */
export const noteVersionSchema = schema("Note Version", {
  note: link<NoteObject>(),
  text: string(),
  at: unixMilliseconds(),
});

export type NoteVersionData = DataOf<typeof noteVersionSchema>;
export type NoteVersionObject = EncodedObject<NoteVersionData>;
