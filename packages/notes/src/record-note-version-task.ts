import { type Link, readObject } from "@estoc/object";
import type { Reading, Task, TaskOutcome } from "@estoc/task";
import { type NoteObject, type NoteVersionObject, noteSchema, noteVersionOf } from "./schema.ts";

export class RecordNoteVersionTask implements Task<NoteVersionObject> {
  readonly #note: Link<NoteObject>;
  readonly #text: string;

  constructor(note: Link<NoteObject>, text: string) {
    this.#note = note;
    this.#text = text;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<NoteVersionObject>> {
    const note = await readObject(reading, this.#note, noteSchema);
    const version = noteVersionOf(note, this.#text, reading.at);
    return { output: version, batch: { statements: [version] } };
  }
}
