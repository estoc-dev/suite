import { encodeObject, type Link, LinkValue, type ValueMap } from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  BlobsBackend,
  CollectionQueryable,
  FunctionTable,
  heldBlobs,
  indexOver,
  linkedBlob,
  NamedFunction,
  OutcomesBackend,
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

async function backendHoldingNote(): Promise<BlobsBackend> {
  const backend = new BlobsBackend(memoryDatabases());
  await new CollectionQueryable(new OutcomesBackend(backend)).store.commit({
    roots: [note.link],
    blobs: [note.bytes, ...noteSchema.blobs],
  });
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

describe("a queryable", () => {
  it("runs the function its table holds under the name of an index, whichever function the index was made of", async () => {
    const [texts, others] = [textsNamed(), textsNamed(undefined, "other")];
    const ofTable = textsNamed(texts.name, "table");
    const queryable = new CollectionQueryable(
      new OutcomesBackend(await backendHoldingNote()),
      new FunctionTable([ofTable, others]),
    );
    expect(await textsOf(indexOver(heldBlobs, texts).boundTo(await queryable.snapshot()))).toEqual(["table"]);
    expect(await textsOf(indexOver(heldBlobs, others).boundTo(await queryable.snapshot()))).toEqual(["other"]);
  });

  it("runs functions that give rows of different schemas", async () => {
    const sizeSchema = schema("Size", { size: integer() });
    const sizes = new NamedFunction(crypto.randomUUID(), "sizes", sizeSchema, ({ bytes }) => [{ size: bytes.length }]);
    const texts = textsNamed();
    const queryable = new CollectionQueryable(
      new OutcomesBackend(await backendHoldingNote()),
      new FunctionTable([texts, sizes]),
    );
    expect(await rowsOf(indexOver(heldBlobs, texts).boundTo(await queryable.snapshot()))).toEqual([{ text: "read" }]);
    expect(await rowsOf(indexOver(heldBlobs.rowsOf(noteSchema), sizes).boundTo(await queryable.snapshot()))).toEqual([
      { size: note.bytes.length },
    ]);
  });

  it("refuses to read an index of a function its table lacks, and keeps no failure of it", async () => {
    const texts = textsNamed();
    const backend = await backendHoldingNote();
    const index = indexOver(heldBlobs, texts);
    for (const queryable of [
      new CollectionQueryable(new OutcomesBackend(backend)),
      new CollectionQueryable(new OutcomesBackend(backend), new FunctionTable([textsNamed()])),
    ])
      await expect(textsOf(index.boundTo(await queryable.snapshot()))).rejects.toThrow(
        `an index reads rows of Text of the function named ${texts.name}, and the table of functions holds none`,
      );
    const queryable = new CollectionQueryable(new OutcomesBackend(backend), new FunctionTable([texts]));
    expect(await textsOf(index.boundTo(await queryable.snapshot()))).toEqual(["read"]);
    expect(await failuresOf(index.boundTo(await queryable.snapshot()))).toEqual([]);
  });

  it("refuses to read an index where its function of that name gives rows of another schema", async () => {
    const texts = textsNamed();
    const titles = new NamedFunction(texts.name, "titles", schema("Title", { text: string() }), () => []);
    const queryable = new CollectionQueryable(
      new OutcomesBackend(await backendHoldingNote()),
      new FunctionTable([titles]),
    );
    await expect(textsOf(indexOver(heldBlobs, texts).boundTo(await queryable.snapshot()))).rejects.toThrow(
      `an index reads rows of Text of the function named ${texts.name}, and the table of functions holds none`,
    );
  });

  it("refuses to read an index of a function its table lacks though what the function gave is kept", async () => {
    const texts = textsNamed();
    const backend = await backendHoldingNote();
    const index = indexOver(heldBlobs, texts);
    const queryable = new CollectionQueryable(new OutcomesBackend(backend), new FunctionTable([texts]));
    expect(await textsOf(index.boundTo(await queryable.snapshot()))).toEqual(["read"]);
    await expect(
      textsOf(index.boundTo(await new CollectionQueryable(new OutcomesBackend(backend)).snapshot())),
    ).rejects.toThrow("the table of functions holds none");
  });

  it("refuses to read rows joined to those of a function its table lacks", async () => {
    const pointerSchema = schema("Pointer", { to: link() });
    const pointer = encodeObject(pointerSchema, { to: new LinkValue(note.link as Link<unknown>) });
    const backend = await backendHoldingNote();
    const queryable = new CollectionQueryable(new OutcomesBackend(backend));
    await queryable.store.commit({ roots: [pointer.link], blobs: [pointer.bytes, ...pointerSchema.blobs] });
    const joined = heldBlobs.rowsOf(pointerSchema).rowsJoinedAt("to", indexOver(linkedBlob, textsNamed()));
    const read = async () => {
      for await (const _ of joined.boundTo(await queryable.snapshot()));
    };
    await expect(read()).rejects.toThrow("the table of functions holds none");
  });
});
