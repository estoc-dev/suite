import { encodeObject, type Link, LinkValue } from "@estoc/object";
import { heldBlobs as declaredBlobs } from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { CollectionQueryable, FunctionTable, type HeldBlob, heldBlobs, NamedFunction } from "../src/index.ts";
import { failuresOf } from "./objects.ts";
import { note, noteSchema, putNoteIn, rowsOf, textSchema, textsNamed, textsOf } from "./texts.ts";

async function backendHoldingNote(): Promise<BlobsBackend> {
  const backend = new BlobsBackend(memoryDatabase());
  await putNoteIn(backend);
  return backend;
}

describe("a named function", () => {
  it("is refused by the compiler where it gives a row that leaves out a field of its rows", () => {
    // @ts-expect-error: a row of Text holds a text.
    new NamedFunction(crypto.randomUUID(), "texts", textSchema, () => [{}]);
  });

  it("is, to the compiler, no object that holds a name, a label, the rows and a function", () => {
    const texts = { name: crypto.randomUUID(), label: "texts", rows: textSchema, rowsOfBlob: () => [{ text: "read" }] };
    // @ts-expect-error: an index is over what `NamedFunction` made.
    heldBlobs.rowsOfFunction(texts);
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
      new Store(await backendHoldingNote()),
      new FunctionTable([ofTable, others]),
    );
    expect(
      await textsOf(heldBlobs.rowsOfFunction(texts).boundTo(queryable.collectionOf(await queryable.store.snapshot()))),
    ).toEqual(["table"]);
    expect(
      await textsOf(heldBlobs.rowsOfFunction(others).boundTo(queryable.collectionOf(await queryable.store.snapshot()))),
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
    expect((await queryable.rowsOf(snapshot, declared, ["text"])).map(({ data }) => data)).toEqual([{ text: "table" }]);
    expect(await queryable.rowCountOf(snapshot, declared.rowsWhere("text", "table"))).toBe(1);
    expect(await queryable.rowCountOf(snapshot, declared.rowsWhere("text", "read"))).toBe(0);
  });

  it("refuses rows declared of a function where its table holds none of that name", async () => {
    const texts = textsNamed();
    const queryable = new CollectionQueryable(new Store(await backendHoldingNote()), new FunctionTable([]));
    await expect(
      queryable.rowsOf(await queryable.store.snapshot(), declaredBlobs.rowsOfFunction(texts), []),
    ).rejects.toThrow(
      `an index reads rows of Text of the function named ${texts.name}, and the table of functions holds none`,
    );
  });

  it("runs functions that give rows of different schemas", async () => {
    const sizeSchema = schema("Size", { size: integer() });
    const sizes = new NamedFunction(crypto.randomUUID(), "sizes", sizeSchema, ({ bytes }) => [{ size: bytes.length }]);
    const texts = textsNamed();
    const queryable = new CollectionQueryable(new Store(await backendHoldingNote()), new FunctionTable([texts, sizes]));
    expect(
      await rowsOf(heldBlobs.rowsOfFunction(texts).boundTo(queryable.collectionOf(await queryable.store.snapshot()))),
    ).toEqual([{ text: "read" }]);
    expect(
      await rowsOf(
        heldBlobs
          .rowsOf(noteSchema)
          .rowsOfFunction(sizes)
          .boundTo(queryable.collectionOf(await queryable.store.snapshot())),
      ),
    ).toEqual([{ size: note.bytes.length }]);
  });

  it("gives a function no receiver as it runs it", async () => {
    const sizeSchema = schema("Size", { size: integer() });
    function sizesOfBlob(this: void, { bytes }: HeldBlob) {
      if (this !== undefined) throw new Error("the function was given a receiver");
      return [{ size: bytes.length }];
    }
    const sizes = new NamedFunction(crypto.randomUUID(), "sizes", sizeSchema, sizesOfBlob);
    const queryable = new CollectionQueryable(new Store(await backendHoldingNote()), new FunctionTable([sizes]));
    const sizesOfNotes = heldBlobs
      .rowsOf(noteSchema)
      .rowsOfFunction(sizes)
      .boundTo(queryable.collectionOf(await queryable.store.snapshot()));
    expect(await rowsOf(sizesOfNotes)).toEqual([{ size: note.bytes.length }]);
    expect(await failuresOf(sizesOfNotes)).toEqual([]);
  });

  it("refuses to read an index where its function of that name gives rows of another schema", async () => {
    const texts = textsNamed();
    const titles = new NamedFunction(texts.name, "titles", schema("Title", { text: string() }), () => []);
    const queryable = new CollectionQueryable(new Store(await backendHoldingNote()), new FunctionTable([titles]));
    await expect(
      textsOf(heldBlobs.rowsOfFunction(texts).boundTo(queryable.collectionOf(await queryable.store.snapshot()))),
    ).rejects.toThrow(
      `an index reads rows of Text of the function named ${texts.name}, and the table of functions holds none`,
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
      for await (const _ of joined.boundTo(queryable.collectionOf(await queryable.store.snapshot())));
    };
    await expect(read()).rejects.toThrow("the table of functions holds none");
  });
});
