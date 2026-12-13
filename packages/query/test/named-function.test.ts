import { Bytes, blobsOf, encodeObject, type Link, LinkValue, type Reader } from "@estoc/object";
import { bytes, type DataOf, integer, link, schema, string } from "@estoc/schema";
import { describe, expect, expectTypeOf, it } from "vitest";
import { BlobWithClosure, FunctionTable, type heldBlobs, NamedFunction } from "../src/index.ts";

const text = schema("Text", { text: string() });

const textsNamed = (name = crypto.randomUUID(), label = "texts") =>
  new NamedFunction(name, label, text, () => [{ text: label }]);

type Texts = NamedFunction<DataOf<typeof text>>;

type PublicMembersOf<T> = Pick<T, keyof T>;

const note = new Bytes(new TextEncoder().encode("note"));

const blobOf = (blob: Bytes<unknown>) =>
  BlobWithClosure.readFrom({ get: (link: Link<unknown>) => (link === blob.link ? blob : undefined) }, blob.link);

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

  it("is, to the compiler, no object that holds each public member of one", () => {
    expectTypeOf<PublicMembersOf<Texts>>().not.toExtend<
      Parameters<typeof heldBlobs.rowsOfFunction<DataOf<typeof text>>>[0]
    >();
    expectTypeOf<Iterable<PublicMembersOf<Texts>>>().not.toExtend<ConstructorParameters<typeof FunctionTable>[0]>();
  });

  it("is run, to the compiler, on what `BlobWithClosure` made and on no object that holds each public member of one", () => {
    expectTypeOf<PublicMembersOf<BlobWithClosure>>().not.toExtend<Parameters<Texts["rowsOfBlob"]>[0]>();
  });

  it("is run on a blob with no receiver, and gives each row as an object of its rows", async () => {
    const size = schema("Size", { size: integer() });
    function sizesOfBlob(this: void, { bytes }: Pick<Bytes<unknown>, "bytes">) {
      if (this !== undefined) throw new Error("the function was given a receiver");
      return [{ size: bytes.length }];
    }
    const sizes = new NamedFunction(crypto.randomUUID(), "sizes", size, sizesOfBlob);
    const rows = await rowsOf(sizes.rowsOfBlob(await blobOf(note)));
    expect(rows.map(({ schema, data }) => [schema.link, data])).toEqual([[size.link, { size: note.bytes.length }]]);
  });

  it("is given the link and the bytes of a blob alone, whether the reader holds the blob as bytes or as an object", async () => {
    const blobGiven = schema("Blob Given", { link: string(), bytes: bytes() });
    const blobsGiven = new NamedFunction(crypto.randomUUID(), "blobs given", blobGiven, (blob) => [blob]);
    const object = encodeObject(text, { text: "note" });
    const readers: Reader[] = [
      new Map(blobsOf(object).map((blob) => [blob.link, blob])),
      new Map(blobsOf(object).map((blob) => [blob.link, new Bytes(blob.bytes)])),
    ];
    for (const reader of readers) {
      const rows = await rowsOf(blobsGiven.rowsOfBlob(await BlobWithClosure.readFrom(reader, object.link)));
      expect(rows.map(({ link }) => link)).toEqual([
        encodeObject(blobGiven, { link: object.link, bytes: object.bytes }).link,
      ]);
    }
  });

  it("throws on a blob where a row it gives links outside the closure of that blob", async () => {
    const pointer = schema("Pointer", { to: link() });
    const elsewhere = new Bytes(new TextEncoder().encode("elsewhere")).link;
    const pointing = new NamedFunction(crypto.randomUUID(), "pointing", pointer, () => [
      { to: new LinkValue(elsewhere) },
    ]);
    await expect(rowsOf(pointing.rowsOfBlob(await blobOf(note)))).rejects.toThrow(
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
