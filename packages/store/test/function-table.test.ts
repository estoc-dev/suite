import { encodeObject, type Link, LinkValue } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import {
  FunctionTable,
  type HeldBlob,
  heldBlobs,
  indexOver,
  linkedBlob,
  type NamedFunction,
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

const textsNamed = (name = crypto.randomUUID(), text = "read"): NamedFunction<Text> => ({
  name,
  label: `texts of ${text}`,
  rows: textSchema,
  rowsOf: ({ link }: HeldBlob) => (link === note.link ? [{ text }] : []),
});

async function backendHoldingNote(): Promise<SqliteBackend> {
  const backend = new SqliteBackend(memoryDatabases());
  await new Store(backend).write({ roots: [note.link], blobs: [note.bytes, ...noteSchema.blobs] });
  return backend;
}

async function textsOf(rows: UniformCollection<Text>): Promise<string[]> {
  const texts: string[] = [];
  for await (const { data } of rows) texts.push(data.text);
  return texts;
}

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
    const titles = { ...texts, rows: schema("Title", { text: string() }) };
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
    await store.write({ roots: [pointer.link], blobs: [pointer.bytes, ...pointerSchema.blobs] });
    const joined = heldBlobs.rowsOf(pointerSchema).rowsJoinedAt("to", indexOver(linkedBlob, textsNamed()));
    const read = async () => {
      for await (const _ of joined.boundTo(await store.snapshot()));
    };
    await expect(read()).rejects.toThrow("was given none");
  });
});
