import { ascending, descending, type RowQuery } from "@estoc/query";
import { statements } from "@estoc/record";
import { noteSchema, noteVersionSchema } from "./schema.ts";

export const notes = statements.rowsOf(noteSchema);

export const noteVersions = statements.rowsOf(noteVersionSchema);

export const currentNoteVersions: RowQuery<typeof noteVersionSchema> = noteVersions
  .groupedBy("note")
  .rowsOfEachGroup((versions) =>
    versions
      .orderedBy(descending("at"), ascending("text"))
      .rowsWithin("index", 0, 1)
      .collectionLinkedAt("row", versions.memberType),
  );
