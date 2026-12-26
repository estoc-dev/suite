import { ascending, descending, type Rows } from "@estoc/query";
import { statements } from "@estoc/record";
import { noteSchema, noteVersionSchema } from "./schema.ts";

export const notes = statements.rowsOf(noteSchema);

export const noteVersions = statements.rowsOf(noteVersionSchema);

export const currentNoteVersions: Rows<typeof noteVersionSchema> = noteVersions
  .groupedBy("note")
  .rowsOfEachGroup((versions) =>
    versions
      .orderedBy(descending("at"), ascending("text"))
      .rowsWithin("index", 0, 1)
      .collectionLinkedAt("row", versions.memberType),
  );
