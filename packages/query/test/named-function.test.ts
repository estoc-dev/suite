import { type Link, LinkValue, linkOf } from "@estoc/object";
import { integer, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { BlobWithClosure, FunctionTable, type HeldBlob, heldBlobs, NamedFunction } from "../src/index.ts";

const text = schema("Text", { text: string() });

const textsNamed = (name = crypto.randomUUID(), label = "texts") =>
  new NamedFunction(name, label, text, () => [{ text: label }]);

const note = new TextEncoder().encode("note");

const blobOf = (bytes: Uint8Array) =>
  BlobWithClosure.readFrom(
    { get: (blobLink: Link<unknown>) => (blobLink === linkOf(bytes) ? bytes : undefined) },
    linkOf(bytes),
  );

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

  it("is, to the compiler, no object that holds a name, a label, the rows and a function", () => {
    const { name, label, rows, rowsOfBlob } = textsNamed();
    const texts = { name, label, rows, rowsOfBlob };
    // @ts-expect-error: rows are given by what `NamedFunction` made.
    heldBlobs.rowsOfFunction(texts);
    // @ts-expect-error: a table holds what `NamedFunction` made.
    new FunctionTable([texts]);
  });

  it("is run, to the compiler, on what `BlobWithClosure` made and on no object that holds the same", async () => {
    const { link, bytes, reader, closure } = await blobOf(note);
    // @ts-expect-error: a blob is given with the reader that `BlobWithClosure` made of its closure.
    await expect(rowsOf(textsNamed().rowsOfBlob({ link, bytes, reader, closure }))).resolves.toHaveLength(1);
  });

  it("is run on a blob with no receiver, and gives each row as an object of its rows", async () => {
    const size = schema("Size", { size: integer() });
    function sizesOfBlob(this: void, { bytes }: HeldBlob) {
      if (this !== undefined) throw new Error("the function was given a receiver");
      return [{ size: bytes.length }];
    }
    const sizes = new NamedFunction(crypto.randomUUID(), "sizes", size, sizesOfBlob);
    const rows = await rowsOf(sizes.rowsOfBlob(await blobOf(note)));
    expect(rows.map(({ schema, data }) => [schema.link, data])).toEqual([[size.link, { size: note.length }]]);
  });

  it("throws on a blob where a row it gives links outside the closure of that blob", async () => {
    const pointer = schema("Pointer", { to: link() });
    const elsewhere = linkOf(new TextEncoder().encode("elsewhere"));
    const pointing = new NamedFunction(crypto.randomUUID(), "pointing", pointer, () => [
      { to: new LinkValue(elsewhere) },
    ]);
    await expect(rowsOf(pointing.rowsOfBlob(await blobOf(note)))).rejects.toThrow(
      `a row of ${linkOf(note)} links to ${elsewhere}, which is not in its closure`,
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
