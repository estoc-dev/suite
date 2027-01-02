import { type App, listOf } from "@estoc/app";
import { ascending } from "@estoc/query";
import { currentNoteVersions } from "./notes.ts";
import { noteVersionSchema } from "./schema.ts";

export const notesList = listOf(currentNoteVersions, "Notes", [ascending("at")]);

export const notesApp: App = {
  lists: [notesList],
  actions: [],
  triggers: [],
  services: [],
  pageRootSchemas: [noteVersionSchema],
};
