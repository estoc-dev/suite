import { blobsOf, type Link } from "@estoc/object";
import type { Reading, Task, TaskOutcome } from "@estoc/store";
import { type NoteObject, type NoteVersionObject, noteVersionOf } from "./schema.ts";

export class RecordNoteVersionTask implements Task<NoteVersionObject> {
  readonly #note: Link<NoteObject>;
  readonly #text: string;

  constructor(note: Link<NoteObject>, text: string) {
    this.#note = note;
    this.#text = text;
  }

  async outcomeAt({ at }: Reading): Promise<TaskOutcome<NoteVersionObject>> {
    const version = noteVersionOf(this.#note, this.#text, at);
    return { output: version, batch: { statements: [version.link], blobs: blobsOf(version) } };
  }
}
