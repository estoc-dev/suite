import { encodeObject, type Link, LinkValue } from "@estoc/object";
import { heldBlobs as declaredBlobs } from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { CollectionQueryable, FunctionTable, heldBlobs, NamedFunction } from "../src/index.ts";
import { note, noteSchema, putNoteIn, rowsOf, textsNamed, textsOf } from "./texts.ts";

async function backendHoldingNote(): Promise<BlobsBackend> {
  const backend = new BlobsBackend(memoryDatabase());
  await putNoteIn(backend);
  return backend;
}

describe("a queryable", () => {
  it("runs the function its table holds under the name of an index, whichever function the index was made of", async () => {
    const [texts, others] = [textsNamed(), textsNamed(undefined, "other")];
    const ofTable = textsNamed(texts.name, "table");
    const queryable = new CollectionQueryable(
      new Store(await backendHoldingNote()),
      new FunctionTable([ofTable, others]),
    );
    expect(
      await textsOf(queryable.sourceAt(await queryable.store.snapshot()), heldBlobs.rowsOfFunction(texts)),
    ).toEqual(["table"]);
    expect(
      await textsOf(queryable.sourceAt(await queryable.store.snapshot()), heldBlobs.rowsOfFunction(others)),
    ).toEqual(["other"]);
  });

  it("reads rows declared of a function with no queryable at hand, by the function its table holds under that name", async () => {
    const texts = textsNamed();
    const declared = declaredBlobs.rowsOfFunction(texts);
    const queryable = new CollectionQueryable(
      new Store(await backendHoldingNote()),
      new FunctionTable([textsNamed(texts.name, "table")]),
    );
    const snapshot = await queryable.store.snapshot();
    expect((await queryable.readsAt(snapshot).rowsOf(declared)).map(({ data }) => data)).toEqual([{ text: "table" }]);
    expect(await queryable.readsAt(snapshot).rowCountOf(declared.rowsWhere("text", "table"))).toBe(1);
    expect(await queryable.readsAt(snapshot).rowCountOf(declared.rowsWhere("text", "read"))).toBe(0);
  });

  it("refuses rows declared of a function where its table holds none of that name", async () => {
    const texts = textsNamed();
    const queryable = new CollectionQueryable(new Store(await backendHoldingNote()), new FunctionTable([]));
    await expect(
      queryable.readsAt(await queryable.store.snapshot()).rowsOf(declaredBlobs.rowsOfFunction(texts)),
    ).rejects.toThrow(
      `rows of Text are given by the function named ${texts.name}, and the table of functions holds none`,
    );
  });

  it("runs functions that give rows of different schemas", async () => {
    const sizeSchema = schema("Size", { size: integer() });
    const sizes = new NamedFunction(crypto.randomUUID(), "sizes", sizeSchema, ({ bytes }) => [{ size: bytes.length }]);
    const texts = textsNamed();
    const queryable = new CollectionQueryable(new Store(await backendHoldingNote()), new FunctionTable([texts, sizes]));
    expect(await rowsOf(queryable.sourceAt(await queryable.store.snapshot()), heldBlobs.rowsOfFunction(texts))).toEqual(
      [{ text: "read" }],
    );
    expect(
      await rowsOf(
        queryable.sourceAt(await queryable.store.snapshot()),
        heldBlobs.rowsOf(noteSchema).rowsOfFunction(sizes),
      ),
    ).toEqual([{ size: note.bytes.length }]);
  });

  it("refuses to read an index where its function of that name gives rows of another schema", async () => {
    const texts = textsNamed();
    const titles = new NamedFunction(texts.name, "titles", schema("Title", { text: string() }), () => []);
    const queryable = new CollectionQueryable(new Store(await backendHoldingNote()), new FunctionTable([titles]));
    await expect(
      textsOf(queryable.sourceAt(await queryable.store.snapshot()), heldBlobs.rowsOfFunction(texts)),
    ).rejects.toThrow(
      `rows of Text are given by the function named ${texts.name}, and the table of functions holds none`,
    );
  });

  it("refuses to read rows joined to those of a function its table lacks", async () => {
    const pointerSchema = schema("Pointer", { to: link() });
    const pointer = encodeObject(pointerSchema, { to: new LinkValue(note.link as Link<unknown>) });
    const backend = await backendHoldingNote();
    const queryable = new CollectionQueryable(new Store(backend));
    await queryable.store.commit({ roots: [pointer.link], blobs: [pointer.bytes, ...pointerSchema.blobs] });
    const joined = heldBlobs.rowsOf(pointerSchema).rowsJoinedAt("to", heldBlobs.rowsOfFunction(textsNamed()));
    const read = async () => {
      for (const _ of await queryable.sourceAt(await queryable.store.snapshot()).rowsOf(joined));
    };
    await expect(read()).rejects.toThrow("the table of functions holds none");
  });
});
