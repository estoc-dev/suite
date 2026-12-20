import { ascending, descending, type Rows, recordedStatements } from "@estoc/query";
import { noteSchema, noteVersionSchema } from "./schema.ts";

export const notes = recordedStatements.rowsOf(noteSchema);

export const noteVersions = recordedStatements.rowsOf(noteVersionSchema);

export const currentNoteVersions: Rows<typeof noteVersionSchema> = noteVersions
  .groupedBy("note")
  .rowsOfEachGroup((versions) =>
    versions.orderedBy(descending("at"), ascending("text")).rowsWithin("index", 0, 1).collectionLinkedAt("row"),
  );
