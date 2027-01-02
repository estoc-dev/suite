import { DataObject, encodeObject, type Link } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { composeNote, type NoteObject, type NoteVersionObject, noteSchema, noteVersionSchema } from "../src/index.ts";

export const newQueryable = () =>
  new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());

export const noteAt = (at: number): NoteObject => encodeObject(noteSchema, { at, nonce: new Uint8Array(16) });

export async function write({ store }: Queryable, text: string, at: number): Promise<NoteObject> {
  const version = composeNote(text, at);
  await store.commit([version]);
  return new DataObject(await version.readLinkedObject(version.data.note.link), noteSchema);
}

export async function revise(
  { store }: Queryable,
  note: NoteObject,
  text: string,
  at: number,
): Promise<Link<NoteVersionObject>> {
  const version = encodeObject(noteVersionSchema, { note, text, at });
  await store.commit([version]);
  return version.link;
}
