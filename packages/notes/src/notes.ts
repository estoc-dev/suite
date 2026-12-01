import { type Link, LinkValue } from "@estoc/object";
import { recordedStatements, type View } from "@estoc/store";
import {
  type NoteObject,
  type NoteVersionData,
  type NoteVersionObject,
  noteSchema,
  noteVersionSchema,
} from "./schema.ts";

export const notes = recordedStatements.rowsOf(noteSchema);

export const noteVersions = recordedStatements.rowsOf(noteVersionSchema);

/**
 * The current version of a note is the one with the latest `at`, whichever was recorded last. Two
 * versions of a note at one `at` are told apart by their links.
 */
export interface CurrentNotes {
  versions(): AsyncIterable<NoteVersionObject>;
  versionOf(note: Link<NoteObject>): Promise<NoteVersionObject | undefined>;
}

export const currentNotesView: View<NoteVersionData, CurrentNotes> = {
  index: noteVersions,
  read: (rows) => ({
    versions: async function* () {
      let latest: NoteVersionObject | undefined;
      for await (const version of rows.orderedBy("note", "at")) {
        if (latest !== undefined && latest.data.note.link !== version.data.note.link) yield latest;
        latest = version;
      }
      if (latest !== undefined) yield latest;
    },
    versionOf: async (note) => {
      let latest: NoteVersionObject | undefined;
      for await (const version of rows.rowsWhere("note", new LinkValue(note)).orderedBy("at")) latest = version;
      return latest;
    },
  }),
};
