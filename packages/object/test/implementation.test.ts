import { describe, expect, expectTypeOf, it } from "vitest";
import {
  AbsentBlob,
  Blob,
  type DataObject,
  encodeObject,
  encodeSchema,
  GivenBlobs,
  type Implementation,
  Implementations,
  type Link,
  ObjectValue,
  objectFormat,
  type Reader,
  Reference,
  readObject,
  TaggedObject,
} from "../src/index.ts";
import { schemaTaking } from "./documents.ts";

interface Text {
  readonly link: Link<unknown>;
  readonly text: string;
}

const plain = encodeSchema({ title: "Plain", fields: { text: { type: "string" } } });
const quote = encodeSchema({ title: "Quote", fields: { quotes: { type: "link" } } });
const other = schemaTaking("text");

const plainText: Implementation<Text, typeof plain> = {
  schema: plain,
  read: ({ link, data }) => ({ link, text: data.text }),
};
const quotedText: Implementation<Text, typeof quote> = {
  schema: quote,
  async read(object, scope) {
    const quoted = await texts.read(await readObject(object.data.quotes, scope), scope);
    return { link: object.link, text: `"${quoted.text}"` };
  },
};
const texts = new Implementations([plainText, quotedText]);

const hello = encodeObject(plain, { text: "hello" });
const echo = encodeObject(quote, { quotes: Reference.fromBlob(hello) });
const blobs = (...held: Blob[]) => new GivenBlobs(held);

describe("implementations", () => {
  it("read each object with the implementation of the schema it names", async () => {
    await expect(texts.read(hello)).resolves.toEqual({ link: hello.link, text: "hello" });
    await expect(texts.read(echo)).resolves.toEqual({ link: echo.link, text: '"hello"' });
  });

  it("read the quoted text from the same reader as the quote", async () => {
    const read = new TaggedObject(new Blob(echo.bytes), blobs(hello, plain, quote));
    await expect(texts.read(read)).resolves.toEqual({ link: echo.link, text: '"hello"' });
  });

  it("read the quoted text from the scope where the quote is read with nothing", async () => {
    const read = new TaggedObject(new Blob(echo.bytes));
    await expect(texts.read(read, blobs(hello, plain, quote))).resolves.toEqual({ link: echo.link, text: '"hello"' });
  });

  it("give an implementation the object and the scope it is read with", () => {
    expectTypeOf(quotedText.read).parameters.toEqualTypeOf<[DataObject<typeof quote>, Reader]>();
  });

  it("read as the shape their implementations give, with no type named for it", () => {
    expectTypeOf(texts.read).returns.toEqualTypeOf<Promise<Text>>();
  });

  it("give the implementation of a schema by its link", () => {
    expect(texts.implementationOf(plain.link)).toBe(plainText);
    expect(texts.implementationOf(quote.link)).toBe(quotedText);
  });

  it("give no implementation of a schema that is not one of theirs", () => {
    expect(texts.implementationOf(other.link)).toBeUndefined();
  });

  it("refuse an object written to a schema that is not one of theirs", async () => {
    const object = encodeObject(other, { text: "hello" });
    await expect(texts.read(object)).rejects.toThrow(`${other.link} is not a schema read here`);
  });

  it("refuse an object whose data does not fit its schema", async () => {
    const blob = new Blob(objectFormat.encode(new ObjectValue(plain.link, { body: "hello" })));
    await expect(texts.read(new TaggedObject(blob, new GivenBlobs()))).rejects.toThrow(
      "the data does not fit its schema",
    );
  });

  it("report the missing link when the quoted text is absent", async () => {
    const reading = texts.read(new TaggedObject(new Blob(echo.bytes), blobs(plain, quote)));
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: hello.link });
  });

  it("refuse two implementations of one schema", () => {
    expect(() => new Implementations([plainText, { ...plainText }])).toThrow(
      `${plain.link} is given two implementations`,
    );
  });
});
