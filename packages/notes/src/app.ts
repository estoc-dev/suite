import { type App, listedAction, listOf } from "@estoc/app";
import { ascending } from "@estoc/query";
import { reviseNote, writeNote } from "./actions.ts";
import { currentNoteVersions } from "./notes.ts";

export const notesList = listOf(currentNoteVersions, "Notes", [ascending("at")]);

export const notesApp: App = {
  lists: [notesList],
  actions: [listedAction(writeNote), listedAction(reviseNote)],
  triggers: [],
  services: [],
  pageRootSchemas: [],
};
