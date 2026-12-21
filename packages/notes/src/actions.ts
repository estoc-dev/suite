import { Reference } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { actionOver } from "@estoc/task";
import { RecordNoteTask } from "./record-note-task.ts";
import { RecordNoteVersionTask } from "./record-note-version-task.ts";
import { type NoteObject, type NoteVersionObject, noteSchema } from "./schema.ts";

export const writeNote = actionOver(
  schema("Write Note", { text: string() }),
  schema("Written Note", { note: link<NoteObject>() }),
  async ({ text }, tasks) => ({ note: Reference.fromBlob(await tasks.run(new RecordNoteTask(text))) }),
);

export const reviseNote = actionOver(
  schema("Revise Note", { note: link<NoteObject>(), text: string() }),
  schema("Revised Note", { version: link<NoteVersionObject>() }),
  async ({ note, text }, tasks) => ({
    version: Reference.fromBlob(await tasks.run(new RecordNoteVersionTask(note.link, text))),
  }),
).taking("note", noteSchema);
