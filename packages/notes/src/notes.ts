import { type Index, indexOver, NamedFunction, readGroupOfRows, recordedStatements } from "@estoc/collection";
import type { ValueMap } from "@estoc/object";
import { type NoteVersionData, noteSchema, noteVersionSchema } from "./schema.ts";

export const notes = recordedStatements.rowsOf(noteSchema);

export const noteVersions = recordedStatements.rowsOf(noteVersionSchema);

const latestVersionOfNote = new NamedFunction(
  "b5a77d15-2d73-4bd5-a9e5-446d82d2962c",
  "latest version of a note",
  noteVersionSchema,
  async function* ({ link }, reader) {
    const { rows } = await readGroupOfRows(reader, link, noteVersionSchema);
    // why: rows come in link order, so `>=` keeps the last of several at the latest `at`.
    yield rows.reduce((latest, version) => (version.data.at >= latest.data.at ? version : latest)).data;
  },
);

/** must: the function table of a collection queryable that reads the indexes made here holds each of these. */
export const notesFunctions: readonly NamedFunction<ValueMap>[] = [latestVersionOfNote];

export const currentNoteVersions: Index<NoteVersionData> = indexOver(
  noteVersions.groupedBy("note"),
  latestVersionOfNote,
);
