import type { EncodedObject } from "@estoc/object";
import { type DataOf, link, schema, string, unixMilliseconds } from "@estoc/schema";

/**
 * What the versions of one note link to. `at` is by the clock of the device that wrote the note, and
 * is all that tells two notes apart: two written at one `at` are one note.
 */
export const noteSchema = schema("Note", { at: unixMilliseconds() });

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
