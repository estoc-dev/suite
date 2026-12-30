import { DataObject, encodeObject, type Link } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost } from "@estoc/task";
import { type NoteObject, type NoteVersionObject, noteSchema, reviseNote, writeNote } from "../src/index.ts";

export const newQueryable = () =>
  new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());

export const hostAt = (queryable: Queryable, at: number) => new ActionHost(queryable, () => at);

export const noteAt = (at: number): NoteObject => encodeObject(noteSchema, { at, nonce: new Uint8Array(16) });

export async function record(queryable: Queryable, note: NoteObject): Promise<void> {
  await queryable.store.commit({ roots: [note], at: 0 });
}

export async function write(queryable: Queryable, text: string, at: number): Promise<NoteObject> {
  const { result } = await hostAt(queryable, at).perform(writeNote, encodeObject(writeNote.requestSchema, { text }));
  return new DataObject(await (await queryable.store.readHead()).readObject(result.data.note.link), noteSchema);
}

export async function revise(
  queryable: Queryable,
  note: NoteObject,
  text: string,
  at: number,
): Promise<Link<NoteVersionObject>> {
  const { result } = await hostAt(queryable, at).perform(
    reviseNote,
    encodeObject(reviseNote.requestSchema, { note, text }),
  );
  return result.data.version.link;
}
