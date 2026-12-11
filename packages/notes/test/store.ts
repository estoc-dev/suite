import { blobsOf, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table";
import { perform, Tasks } from "@estoc/task";
import { type NoteObject, type NoteVersionObject, noteSchema, reviseNote, writeNote } from "../src/index.ts";

export const newQueryable = () => new TableQueryable(new Store(new BlobsBackend(nodeDatabase())));

export const tasksAt = (queryable: Queryable, at: number) => new Tasks(queryable, () => at);

export const noteAt = (at: number): NoteObject => encodeObject(noteSchema, { at, nonce: new Uint8Array(16) });

export async function record(queryable: Queryable, note: NoteObject): Promise<void> {
  await queryable.store.commit({ statements: [note.link], blobs: blobsOf(note) });
}

export async function write(queryable: Queryable, text: string, at: number): Promise<Link<NoteObject>> {
  const { result } = await perform(tasksAt(queryable, at), writeNote, { text });
  return result.data.note.link;
}

export async function revise(
  queryable: Queryable,
  note: Link<NoteObject>,
  text: string,
  at: number,
): Promise<Link<NoteVersionObject>> {
  const { result } = await perform(tasksAt(queryable, at), reviseNote, { note: new LinkValue(note), text });
  return result.data.version.link;
}
