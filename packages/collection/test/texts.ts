import { encodeObject, type ValueMap } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { type BlobsBackend, Store } from "@estoc/store";
import { NamedFunction, type Source, type UniformCollection } from "../src/index.ts";

export const noteSchema = schema("Note", { text: string() });
export const textSchema = schema("Text", { text: string() });
type Text = { readonly text: string };

export const note = encodeObject(noteSchema, { text: "soup" });

export const textsNamed = (name = crypto.randomUUID(), text = "read") =>
  new NamedFunction(name, `texts of ${text}`, textSchema, ({ link }) => (link === note.link ? [{ text }] : []));

export async function putNoteIn(backend: BlobsBackend): Promise<void> {
  await new Store(backend).commit({ roots: [note.link], blobs: [note.bytes, ...noteSchema.blobs] });
}

export const rowsOf = async <F extends ValueMap>(source: Source, rows: UniformCollection<F>): Promise<F[]> =>
  (await source.rowsOf(rows)).map(({ data }) => data);

export const textsOf = async (source: Source, rows: UniformCollection<Text>) =>
  (await rowsOf(source, rows)).map(({ text }) => text);
