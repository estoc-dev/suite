import { encodeObject } from "@estoc/object";
import type { Reading, Task, TaskOutcome } from "@estoc/task";
import { type NoteObject, noteSchema, noteVersionOf } from "./schema.ts";

export class RecordNoteTask implements Task<NoteObject> {
  readonly #text: string;

  constructor(text: string) {
    this.#text = text;
  }

  async outcomeAt({ at }: Reading): Promise<TaskOutcome<NoteObject>> {
    const note = encodeObject(noteSchema, { at, nonce: crypto.getRandomValues(new Uint8Array(16)) });
    return { output: note, batch: { statements: [note, noteVersionOf(note, this.#text, at)] } };
  }
}
