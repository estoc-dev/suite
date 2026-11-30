import { type EncodedObject, encodeObject, type Link, readObjectFitting } from "@estoc/object";
import { integer, schema, string } from "@estoc/schema";
import { heldBlobs, type Index, indexOver, type SqliteBackend, Store, type UniformCollection } from "../src/index.ts";

export const note = schema("Note", { text: string() });
export const wordSchema = schema("Word", { word: string() });
export const lengthSchema = schema("Length", { length: integer() });
type WordRow = { readonly word: string };

export const noteOf = (text: string) => encodeObject(note, { text });
export const [first, second, wordless] = [noteOf("a"), noteOf("b c"), noteOf("")];

export function wordsCalling(onRead: (link: Link<unknown>) => void): Index<WordRow> {
  return indexOver(heldBlobs, wordSchema, "words", async function* ({ link }, reader) {
    onRead(link);
    const object = await readObjectFitting(reader, link, note);
    if (object === undefined) return;
    if (object.data.text === "") throw new Error("no words");
    for (const word of object.data.text.split(" ")) yield { word };
  });
}

export async function wordsOf(rows: UniformCollection<WordRow>): Promise<string[]> {
  const words: string[] = [];
  for await (const { data } of rows.orderedBy("word")) words.push(data.word);
  return words;
}

export async function keepIn(store: Store, ...objects: readonly EncodedObject[]): Promise<void> {
  await store.write({
    roots: objects.map(({ link }) => link),
    blobs: [...objects.map(({ bytes }) => bytes), ...note.blobs],
  });
}

export async function storeIn(backend: SqliteBackend): Promise<Store> {
  const store = new Store(backend);
  await keepIn(store, first, second, wordless);
  return store;
}
