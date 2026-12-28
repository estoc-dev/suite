import { Closure, DataObject, decodeBlob, encodeObject, Scope, schemaRoot, TaggedObject } from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { describe, expect, expectTypeOf, it } from "vitest";
import { FunctionTable, type heldBlobs, NamedFunction } from "../src/index.ts";

const text = schema("Text", { text: string() });

const textsNamed = (name = crypto.randomUUID(), label = "texts") =>
  new NamedFunction(name, label, text, () => [{ text: label }]);

type Texts = NamedFunction<typeof text>;

type PublicMembersOf<T> = Pick<T, keyof T>;

const note = encodeObject(text, { text: "note" });

const closureOfNote = () => Closure.readFrom(note);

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
    expectTypeOf<PublicMembersOf<Closure>>().not.toExtend<Parameters<Texts["rowsOfClosure"]>[0]>();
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

  it("is given the root as an object that reads what it links to", async () => {
    const pointer = schema("Pointer", { to: link() });
    const pointing = encodeObject(pointer, { to: note });
    const texts = new NamedFunction(crypto.randomUUID(), "texts", text, async function* (object) {
      const pointed = new DataObject(object, pointer);
      yield new DataObject(await pointed.readLinkedObject(pointed.data.to.link), text).data;
    });
    const rows = await rowsOf(texts.rowsOfClosure(await Closure.readFrom(pointing)));
    expect(rows.map(({ data }) => data)).toEqual([{ text: "note" }]);
  });

  it("is given the root as an object that reads the closure, and not what the object was read of", async () => {
    const pointer = schema("Pointer", { to: link() });
    const scopeNotAsked = new Scope(() => {
      throw new Error("the object is read of the scope it was given with");
    });
    const pointing = new TaggedObject(encodeObject(pointer, { to: note }), scopeNotAsked);
    const texts = new NamedFunction(crypto.randomUUID(), "texts", text, async function* (object) {
      const pointed = new DataObject(object, pointer);
      yield new DataObject(await pointed.readLinkedObject(pointed.data.to.link), text).data;
    });
    const closure = new Closure(pointing, [note, text, pointer, schemaRoot]);
    expect((await rowsOf(texts.rowsOfClosure(closure))).map(({ data }) => data)).toEqual([{ text: "note" }]);
  });

  it("throws on an object where a row it gives links outside its closure", async () => {
    const pointer = schema("Pointer", { to: link() });
    const elsewhere = decodeBlob(new TextEncoder().encode("elsewhere"));
    const pointing = new NamedFunction(crypto.randomUUID(), "pointing", pointer, () => [{ to: elsewhere }]);
    await expect(rowsOf(pointing.rowsOfClosure(await closureOfNote()))).rejects.toThrow(
      `a row of ${note.link} links to ${elsewhere.link}, which is not in its closure`,
    );
  });

  it("gives rows that read the blobs the function gave them to link to, and the closure of each", async () => {
    const pointer = schema("Pointer", { to: link() });
    const pointing = new NamedFunction(crypto.randomUUID(), "pointing", pointer, (object) => [{ to: object }]);
    const rows = await rowsOf(pointing.rowsOfClosure(await closureOfNote()));
    expect(await Promise.all(rows.map(async (row) => (await row.readLinkedBlob(row.data.to.link)).link))).toEqual([
      note.link,
    ]);
    const closures = await Promise.all(rows.map((row) => Closure.readFrom(row)));
    expect(closures.map(({ blobs }) => [...blobs.keys()].toSorted())).toEqual([
      [...rows.map(({ link }) => link), pointer.link, note.link, text.link, schemaRoot.link].toSorted(),
    ]);
  });

  it("gives no rows of an object that it throws on, though it gave some before it threw", async () => {
    const throwing = new NamedFunction(crypto.randomUUID(), "throwing", text, function* () {
      yield { text: "given" };
      throw new Error("the function fails on this object");
    });
    expect(await throwing.rowsGivenOf(await closureOfNote())).toEqual([]);
    const giving = new NamedFunction(crypto.randomUUID(), "giving", text, () => [{ text: "given" }]);
    expect((await giving.rowsGivenOf(await closureOfNote())).map(({ data }) => data)).toEqual([{ text: "given" }]);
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
