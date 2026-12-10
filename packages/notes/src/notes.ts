import { ascending, descending, recordedStatements, type UniformCollection } from "@estoc/collection";
import { type NoteVersionData, noteSchema, noteVersionSchema } from "./schema.ts";

export const notes = recordedStatements.rowsOf(noteSchema);

export const noteVersions = recordedStatements.rowsOf(noteVersionSchema);

export const currentNoteVersions: UniformCollection<NoteVersionData> = noteVersions
  .groupedBy("note")
  .rowsOfEachGroup((versions) =>
    versions
      .orderedBy(descending("at"), ascending("text"))
      .rowsWithin("index", 0, 1)
      .rowsTaking(noteVersionSchema)
      .fieldAt("note", "row", "note")
      .fieldAt("text", "row", "text")
      .fieldAt("at", "row", "at")
      .rows(),
  );
