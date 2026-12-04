import { type App, listedAction, listOf } from "@estoc/app";
import { reviseNote, writeNote } from "./actions.ts";
import { currentNoteVersions, notesFunctions } from "./notes.ts";

export const notesList = listOf(currentNoteVersions, "Notes", ["at"]);

export const notesApp: App = {
  lists: [notesList],
  actions: [listedAction(writeNote), listedAction(reviseNote)],
  triggers: [],
  functions: notesFunctions,
};
