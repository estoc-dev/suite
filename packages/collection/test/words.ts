import { type EncodedObject, encodeObject, type Link, type Reader, readObjectFitting } from "@estoc/object";
import { integer, schema, string } from "@estoc/schema";
import { type BlobsBackend, Store } from "@estoc/store";
import type { SqliteDatabase } from "@estoc/store/sqlite";
import {
  ascending,
  CollectionQueryable,
  type HeldBlob,
  heldBlobs,
  type Index,
  type Source,
  type UniformCollection,
} from "../src/index.ts";
import { functionGiving, functionsMade } from "./objects.ts";

export const note = schema("Note", { text: string() });
export const wordSchema = schema("Word", { word: string() });
export const lengthSchema = schema("Length", { length: integer() });
type WordRow = { readonly word: string };

export const noteOf = (text: string) => encodeObject(note, { text });
export const [first, second, wordless] = [noteOf("a"), noteOf("b c"), noteOf("")];

export const wordsOfBlobCalling = (onRead: (link: Link<unknown>) => void) =>
  async function* ({ link }: HeldBlob, reader: Reader): AsyncIterable<WordRow> {
    onRead(link);
    const object = await readObjectFitting(reader, link, note);
    if (object === undefined) return;
    if (object.data.text === "") throw new Error("no words");
    for (const word of object.data.text.split(" ")) yield { word };
  };

export function wordsCalling(onRead: (link: Link<unknown>) => void): Index<WordRow> {
  return heldBlobs.rowsOfFunction(functionGiving(wordSchema, wordsOfBlobCalling(onRead)));
}

export async function wordsOf(source: Source, rows: UniformCollection<WordRow>): Promise<string[]> {
  const words: string[] = [];
  for (const { data } of await source.rowsInOrderOf(rows.orderedBy(ascending("word")))) words.push(data.word);
  return words;
}

export async function keepIn(store: Store, ...objects: readonly EncodedObject[]): Promise<void> {
  await store.commit({
    roots: objects.map(({ link }) => link),
    blobs: [...objects.map(({ bytes }) => bytes), ...note.blobs],
  });
}

export async function queryableIn(backend: BlobsBackend, database?: SqliteDatabase): Promise<CollectionQueryable> {
  const queryable = new CollectionQueryable(new Store(backend), functionsMade(), database);
  await keepIn(queryable.store, first, second, wordless);
  return queryable;
}
