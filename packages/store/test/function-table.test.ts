import { encodeObject, type Link, LinkValue, type ValueMap } from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  FunctionTable,
  heldBlobs,
  indexOver,
  linkedBlob,
  NamedFunction,
  SqliteBackend,
  Store,
  type UniformCollection,
} from "../src/index.ts";
import { memoryDatabases } from "./databases.ts";
import { failuresOf } from "./objects.ts";

const noteSchema = schema("Note", { text: string() });
const textSchema = schema("Text", { text: string() });
type Text = { readonly text: string };

const note = encodeObject(noteSchema, { text: "soup" });

const textsNamed = (name = crypto.randomUUID(), text = "read") =>
  new NamedFunction(name, `texts of ${text}`, textSchema, ({ link }) => (link === note.link ? [{ text }] : []));

async function backendHoldingNote(): Promise<SqliteBackend> {
  const backend = new SqliteBackend(memoryDatabases());
  await new Store(backend).commit({ roots: [note.link], blobs: [note.bytes, ...noteSchema.blobs] });
  return backend;
}

async function rowsOf<F extends ValueMap>(rows: UniformCollection<F>): Promise<F[]> {
  const listed: F[] = [];
  for await (const { data } of rows) listed.push(data);
  return listed;
}

const textsOf = async (rows: UniformCollection<Text>) => (await rowsOf(rows)).map(({ text }) => text);

describe("a named function", () => {
  it("is refused by the compiler where it gives a row that leaves out a field of its rows", () => {
    // @ts-expect-error: a row of Text holds a text.
    new NamedFunction(crypto.randomUUID(), "texts", textSchema, () => [{}]);
  });

  it("is, to the compiler, no object that holds a name, a label, the rows and a function", () => {
    const texts = { name: crypto.randomUUID(), label: "texts", rows: textSchema, rowsOf: () => [{ text: "read" }] };
    // @ts-expect-error: an index is over what `NamedFunction` made.
    indexOver(heldBlobs, texts);
    // @ts-expect-error: a table holds what `NamedFunction` made.
    new FunctionTable([texts]);
  });
});

describe("a function table", () => {
  it("refuses two functions of one name, and says the label of each", () => {
    const texts = textsNamed();
    const others = textsNamed(texts.name, "other");
    expect(() => new FunctionTable([texts, others])).toThrow(
      `texts of read and texts of other are both named ${texts.name}`,
    );
  });
});

describe("a store", () => {
  it("runs the function its table holds under the name of an index, whichever function the index was made of", async () => {
    const [texts, others] = [textsNamed(), textsNamed(undefined, "other")];
    const ofTable = textsNamed(texts.name, "table");
    const store = new Store(await backendHoldingNote(), new FunctionTable([ofTable, others]));
    expect(await textsOf(indexOver(heldBlobs, texts).boundTo(await store.snapshot()))).toEqual(["table"]);
    expect(await textsOf(indexOver(heldBlobs, others).boundTo(await store.snapshot()))).toEqual(["other"]);
  });

  it("runs functions that give rows of different schemas", async () => {
    const sizeSchema = schema("Size", { size: integer() });
    const sizes = new NamedFunction(crypto.randomUUID(), "sizes", sizeSchema, ({ bytes }) => [{ size: bytes.length }]);
    const texts = textsNamed();
    const store = new Store(await backendHoldingNote(), new FunctionTable([texts, sizes]));
    expect(await rowsOf(indexOver(heldBlobs, texts).boundTo(await store.snapshot()))).toEqual([{ text: "read" }]);
    expect(await rowsOf(indexOver(heldBlobs.rowsOf(noteSchema), sizes).boundTo(await store.snapshot()))).toEqual([
      { size: note.bytes.length },
    ]);
  });

  it("refuses to read an index of a function its table lacks, and keeps no failure of it", async () => {
    const texts = textsNamed();
    const backend = await backendHoldingNote();
    const index = indexOver(heldBlobs, texts);
    for (const store of [new Store(backend), new Store(backend, new FunctionTable([textsNamed()]))])
      await expect(textsOf(index.boundTo(await store.snapshot()))).rejects.toThrow(
        `an index reads rows of Text of the function named ${texts.name}, and the store was given none`,
      );
    const store = new Store(backend, new FunctionTable([texts]));
    expect(await textsOf(index.boundTo(await store.snapshot()))).toEqual(["read"]);
    expect(await failuresOf(index.boundTo(await store.snapshot()))).toEqual([]);
  });

  it("refuses to read an index where its function of that name gives rows of another schema", async () => {
    const texts = textsNamed();
    const titles = new NamedFunction(texts.name, "titles", schema("Title", { text: string() }), () => []);
    const store = new Store(await backendHoldingNote(), new FunctionTable([titles]));
    await expect(textsOf(indexOver(heldBlobs, texts).boundTo(await store.snapshot()))).rejects.toThrow(
      `an index reads rows of Text of the function named ${texts.name}, and the store was given none`,
    );
  });

  it("refuses to read an index of a function its table lacks though what the function gave is kept", async () => {
    const texts = textsNamed();
    const backend = await backendHoldingNote();
    const index = indexOver(heldBlobs, texts);
    const store = new Store(backend, new FunctionTable([texts]));
    expect(await textsOf(index.boundTo(await store.snapshot()))).toEqual(["read"]);
    await expect(textsOf(index.boundTo(await new Store(backend).snapshot()))).rejects.toThrow("was given none");
  });

  it("refuses to read rows joined to those of a function its table lacks", async () => {
    const pointerSchema = schema("Pointer", { to: link() });
    const pointer = encodeObject(pointerSchema, { to: new LinkValue(note.link as Link<unknown>) });
    const backend = await backendHoldingNote();
    const store = new Store(backend);
    await store.commit({ roots: [pointer.link], blobs: [pointer.bytes, ...pointerSchema.blobs] });
    const joined = heldBlobs.rowsOf(pointerSchema).rowsJoinedAt("to", indexOver(linkedBlob, textsNamed()));
    const read = async () => {
      for await (const _ of joined.boundTo(await store.snapshot()));
    };
    await expect(read()).rejects.toThrow("was given none");
  });
});
