import { ascending, descending, type Rows, recordedStatements } from "@estoc/query";
import { type NoteVersionData, noteSchema, noteVersionSchema } from "./schema.ts";

export const notes = recordedStatements.rowsOf(noteSchema);

export const noteVersions = recordedStatements.rowsOf(noteVersionSchema);

export const currentNoteVersions: Rows<NoteVersionData> = noteVersions.groupedBy("note").rowsOfEachGroup((versions) =>
  versions
    .orderedBy(descending("at"), ascending("text"))
    .rowsWithin("index", 0, 1)
    .rowsTaking(noteVersionSchema, (taking) => [
      taking.fieldAt("note", "row", "note"),
      taking.fieldAt("text", "row", "text"),
      taking.fieldAt("at", "row", "at"),
    ]),
);
