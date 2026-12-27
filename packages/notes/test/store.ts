import { DataObject, encodeObject, type Link, Reference } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { Tasks } from "@estoc/task";
import { newRecordStore } from "../../record/test/stores.ts";
import { type NoteObject, type NoteVersionObject, noteSchema, reviseNote, writeNote } from "../src/index.ts";

export const newQueryable = () =>
  new TableQueryable(newRecordStore(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());

export const tasksAt = (queryable: Queryable, at: number) => new Tasks(queryable, () => at);

export const noteAt = (at: number): NoteObject => encodeObject(noteSchema, { at, nonce: new Uint8Array(16) });

export async function record(queryable: Queryable, note: NoteObject): Promise<void> {
  await queryable.store.commit({ roots: [note] });
}

export async function write(queryable: Queryable, text: string, at: number): Promise<NoteObject> {
  const { result } = await writeNote.perform(tasksAt(queryable, at), encodeObject(writeNote.requestSchema, { text }));
  return new DataObject(await (await queryable.store.snapshot()).readObject(result.data.note.link), noteSchema);
}

export async function revise(
  queryable: Queryable,
  note: NoteObject,
  text: string,
  at: number,
): Promise<Link<NoteVersionObject>> {
  const { result } = await reviseNote.perform(
    tasksAt(queryable, at),
    encodeObject(reviseNote.requestSchema, { note: Reference.fromBlob(note), text }),
  );
  return result.data.version.link;
}
