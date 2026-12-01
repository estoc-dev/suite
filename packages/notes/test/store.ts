import { blobsOf, encodeObject, type Link, LinkValue } from "@estoc/object";
import { FunctionTable, perform, SqliteBackend, Store } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import {
  type NoteObject,
  type NoteVersionObject,
  noteSchema,
  notesFunctions,
  reviseNote,
  writeNote,
} from "../src/index.ts";

export const newStore = () => new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(notesFunctions));

export const noteAt = (at: number): NoteObject => encodeObject(noteSchema, { at, nonce: new Uint8Array(16) });

export async function record(store: Store, note: NoteObject): Promise<void> {
  await store.record({ statements: [note.link], blobs: blobsOf(note) });
}

export async function write(store: Store, text: string, at: number): Promise<Link<NoteObject>> {
  const { result } = await perform(store, writeNote, { text }, { clock: () => at });
  return result.data.note.link;
}

export async function revise(
  store: Store,
  note: Link<NoteObject>,
  text: string,
  at: number,
): Promise<Link<NoteVersionObject>> {
  const { result } = await perform(store, reviseNote, { note: new LinkValue(note), text }, { clock: () => at });
  return result.data.version.link;
}
