import { ascending, descending, type RowQuery, roots } from "@estoc/query";
import { noteSchema, noteVersionSchema } from "./schema.ts";

export const notes = roots.rowsOf(noteSchema);

export const noteVersions = roots.rowsOf(noteVersionSchema);

export const currentNoteVersions: RowQuery<typeof noteVersionSchema> = noteVersions
  .groupedBy("note")
  .rowsOfEachGroup((versions) =>
    versions
      .orderedBy(descending("at"), ascending("text"))
      .rowsWithin("index", 0, 1)
      .collectionLinkedAt("row", versions.memberType),
  );
