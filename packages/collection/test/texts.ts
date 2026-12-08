import { encodeObject, type ValueMap } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { type BlobsBackend, Store } from "@estoc/store";
import { NamedFunction, type UniformCollection } from "../src/index.ts";

export const noteSchema = schema("Note", { text: string() });
export const textSchema = schema("Text", { text: string() });
type Text = { readonly text: string };

export const note = encodeObject(noteSchema, { text: "soup" });

export const textsNamed = (name = crypto.randomUUID(), text = "read") =>
  new NamedFunction(name, `texts of ${text}`, textSchema, ({ link }) => (link === note.link ? [{ text }] : []));

export async function putNoteIn(backend: BlobsBackend): Promise<void> {
  await new Store(backend).commit({ roots: [note.link], blobs: [note.bytes, ...noteSchema.blobs] });
}

export async function rowsOf<F extends ValueMap>(rows: UniformCollection<F>): Promise<F[]> {
  const listed: F[] = [];
  for await (const { data } of rows) listed.push(data);
  return listed;
}

export const textsOf = async (rows: UniformCollection<Text>) => (await rowsOf(rows)).map(({ text }) => text);
