import { CollectionQueryable, FunctionTable } from "@estoc/collection";
import { blobsOf, encodeObject, type Link, LinkValue } from "@estoc/object";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { perform, Tasks } from "@estoc/task";
import {
  type NoteObject,
  type NoteVersionObject,
  noteSchema,
  notesFunctions,
  reviseNote,
  writeNote,
} from "../src/index.ts";

export const newQueryable = () =>
  new CollectionQueryable(new Store(new BlobsBackend(nodeDatabase())), new FunctionTable(notesFunctions));

export const tasksAt = (queryable: CollectionQueryable, at: number) => new Tasks(queryable, () => at);

export const noteAt = (at: number): NoteObject => encodeObject(noteSchema, { at, nonce: new Uint8Array(16) });

export async function record(queryable: CollectionQueryable, note: NoteObject): Promise<void> {
  await queryable.store.commit({ statements: [note.link], blobs: blobsOf(note) });
}

export async function write(queryable: CollectionQueryable, text: string, at: number): Promise<Link<NoteObject>> {
  const { result } = await perform(tasksAt(queryable, at), writeNote, { text });
  return result.data.note.link;
}

export async function revise(
  queryable: CollectionQueryable,
  note: Link<NoteObject>,
  text: string,
  at: number,
): Promise<Link<NoteVersionObject>> {
  const { result } = await perform(tasksAt(queryable, at), reviseNote, { note: new LinkValue(note), text });
  return result.data.version.link;
}
