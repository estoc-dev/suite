import { type Link, LinkValue } from "@estoc/object";
import { perform, SqliteBackend, Store } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { type NoteObject, type NoteVersionObject, reviseNote, writeNote } from "../src/index.ts";

export const newStore = () => new Store(new SqliteBackend(nodeDatabases()));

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
