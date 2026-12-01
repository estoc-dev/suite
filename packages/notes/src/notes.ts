import type { ValueMap } from "@estoc/object";
import { type Index, indexOver, NamedFunction, readGroupOfRows, recordedStatements } from "@estoc/store";
import { type NoteVersionData, noteSchema, noteVersionSchema } from "./schema.ts";

export const notes = recordedStatements.rowsOf(noteSchema);

export const noteVersions = recordedStatements.rowsOf(noteVersionSchema);

const latestVersionOfNote = new NamedFunction(
  "b5a77d15-2d73-4bd5-a9e5-446d82d2962c",
  "latest version of a note",
  noteVersionSchema,
  async function* ({ link }, reader) {
    const { rows } = await readGroupOfRows(reader, link, noteVersionSchema);
    // The rows come in the order of their links, so of several at the latest `at` the last stays.
    yield rows.reduce((latest, version) => (version.data.at >= latest.data.at ? version : latest)).data;
  },
);

/** What a store runs to read the indexes made here: its table holds each of them. */
export const notesFunctions: readonly NamedFunction<ValueMap>[] = [latestVersionOfNote];

/**
 * One version of each note: the one with the latest `at`, and of several at that `at`, the one
 * whose link comes last by its code points. The order they were recorded in plays no part.
 */
export const currentNoteVersions: Index<NoteVersionData> = indexOver(
  noteVersions.groupedBy("note"),
  latestVersionOfNote,
);
