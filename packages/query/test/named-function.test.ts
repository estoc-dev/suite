import { Blob, Closure, DataObject, encodeObject, HeldBlobs, LinkValue, readObject, TaggedObject } from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { assert, describe, expect, expectTypeOf, it } from "vitest";
import { FunctionTable, type heldBlobs, NamedFunction } from "../src/index.ts";

const text = schema("Text", { text: string() });

const textsNamed = (name = crypto.randomUUID(), label = "texts") =>
  new NamedFunction(name, label, text, () => [{ text: label }]);

type Texts = NamedFunction<typeof text>;

type PublicMembersOf<T> = Pick<T, keyof T>;

const note = encodeObject(text, { text: "note" });

const closureOfNote = () =>
  Closure.readFrom(new Map([note, ...text.blobs].map((blob) => [blob.link, blob])), note.link);

async function rowsOf<T>(rows: AsyncIterable<T>): Promise<T[]> {
  const given: T[] = [];
  for await (const row of rows) given.push(row);
  return given;
}

describe("a named function", () => {
  it("is refused by the compiler where it gives a row that leaves out a field of its rows", () => {
    // @ts-expect-error: a row of Text holds a text.
    new NamedFunction(crypto.randomUUID(), "texts", text, () => [{}]);
  });

  it("requires more than its public members to satisfy the compiler", () => {
    expectTypeOf<PublicMembersOf<Texts>>().not.toExtend<Parameters<typeof heldBlobs.rowsOfFunction<typeof text>>[0]>();
    expectTypeOf<Iterable<PublicMembersOf<Texts>>>().not.toExtend<ConstructorParameters<typeof FunctionTable>[0]>();
  });

  it("rejects the public members of a closure alone at compile time", () => {
    expectTypeOf<PublicMembersOf<Closure<TaggedObject>>>().not.toExtend<Parameters<Texts["rowsOfClosure"]>[0]>();
  });

  it("is run on the root of a closure with no receiver, and gives each row as an object of its rows", async () => {
    const size = schema("Size", { size: integer() });
    function sizesOfObject(this: void, { bytes }: TaggedObject) {
      if (this !== undefined) throw new Error("the function was given a receiver");
      return [{ size: bytes.length }];
    }
    const sizes = new NamedFunction(crypto.randomUUID(), "sizes", size, sizesOfObject);
    const rows = await rowsOf(sizes.rowsOfClosure(await closureOfNote()));
    expect(rows.map(({ schema, data }) => [schema.link, data])).toEqual([[size.link, { size: note.bytes.length }]]);
  });

  it("is given the root as an object that reads what it links to, and nothing outside its closure", async () => {
    const pointer = schema("Pointer", { to: link() });
    const pointing = encodeObject(pointer, { to: new LinkValue(note) });
    const outside = new Blob(new TextEncoder().encode("outside"));
    const reader = new Map([pointing, note, outside, ...pointer.blobs, ...text.blobs].map((blob) => [blob.link, blob]));
    const texts = new NamedFunction(crypto.randomUUID(), "texts", text, async function* (object) {
      expect(await new HeldBlobs([object]).get(outside.link)).toBeUndefined();
      yield (await readObject(object, new DataObject(object, pointer).data.to.link, text)).data;
    });
    const rows = await rowsOf(texts.rowsOfClosure(await Closure.readFrom(reader, pointing.link)));
    expect(rows.map(({ data }) => data)).toEqual([{ text: "note" }]);
  });

  it("is given a root whose linked objects, however they are read of it, read nothing outside its closure", async () => {
    const pointer = schema("Pointer", { to: link() });
    const pointing = encodeObject(pointer, { to: new LinkValue(note) });
    const outside = new Blob(new TextEncoder().encode("outside"));
    const reader = new Map([pointing, note, outside, ...pointer.blobs, ...text.blobs].map((blob) => [blob.link, blob]));
    const texts = new NamedFunction(crypto.randomUUID(), "texts", text, async function* (object) {
      const noteLink = new DataObject(object, pointer).data.to.link;
      const readings = [await new HeldBlobs([object]).get(noteLink), await readObject(object, noteLink)];
      for (const linked of readings) {
        assert.instanceOf(linked, TaggedObject);
        expect(await new HeldBlobs([linked]).get(outside.link)).toBeUndefined();
        yield new DataObject(linked, text).data;
      }
    });
    const rows = await rowsOf(texts.rowsOfClosure(await Closure.readFrom(reader, pointing.link)));
    expect(rows.map(({ data }) => data)).toEqual([{ text: "note" }, { text: "note" }]);
  });

  it("throws on an object where a row it gives links outside its closure", async () => {
    const pointer = schema("Pointer", { to: link() });
    const elsewhere = new Blob(new TextEncoder().encode("elsewhere")).link;
    const pointing = new NamedFunction(crypto.randomUUID(), "pointing", pointer, () => [
      { to: new LinkValue(elsewhere) },
    ]);
    await expect(rowsOf(pointing.rowsOfClosure(await closureOfNote()))).rejects.toThrow(
      `a row of ${note.link} links to ${elsewhere}, which is not in its closure`,
    );
  });
});

describe("a function table", () => {
  it("refuses two functions of one name, and says the label of each", () => {
    const texts = textsNamed();
    const others = textsNamed(texts.name, "other");
    expect(() => new FunctionTable([texts, others])).toThrow(`texts and other are both named ${texts.name}`);
  });

  it("gives the function of a name that gives rows of the schema asked, and refuses where it holds none such", () => {
    const texts = textsNamed();
    const table = new FunctionTable([texts, textsNamed()]);
    expect(table.functionNamed(texts.name, text)).toBe(texts);

    const [title, otherName] = [schema("Title", { text: string() }), crypto.randomUUID()];
    expect(() => table.functionNamed(texts.name, title)).toThrow(
      `rows of Title are given by the function named ${texts.name}, and the table of functions holds none`,
    );
    expect(() => table.functionNamed(otherName, text)).toThrow(
      `rows of Text are given by the function named ${otherName}, and the table of functions holds none`,
    );
  });
});
