import { describe, expect, expectTypeOf, it } from "vitest";
import {
  AbsentBlob,
  Blob,
  type DataObject,
  encodeObject,
  encodeSchema,
  type Implementation,
  Implementations,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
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
  async read({ link, data }, reader) {
    const quoted = await texts.read(data.quotes.link, reader);
    return { link, text: `"${quoted.text}"` };
  },
};
const texts = new Implementations([plainText, quotedText]);

const hello = encodeObject(plain, { text: "hello" });
const echo = encodeObject(quote, { quotes: new LinkValue(hello.link) });
const blobs = (...objects: DataObject[]) => new Map(objects.map((object) => [object.link, object]));

describe("implementations", () => {
  it("read each object with the implementation of the schema it names", async () => {
    const reader = blobs(hello, echo);
    await expect(texts.read(hello.link, reader)).resolves.toEqual({ link: hello.link, text: "hello" });
    await expect(texts.read(echo.link, reader)).resolves.toEqual({ link: echo.link, text: '"hello"' });
  });

  it("give an implementation an object that reads what it links to of the reader", async () => {
    const quotedBytes: Implementation<Uint8Array, typeof quote> = {
      schema: quote,
      read: async (object) => (await object.readLinkedBlob(object.data.quotes.link)).bytes,
    };
    const reading = new Implementations([quotedBytes]).read(echo.link, blobs(hello, echo));
    await expect(reading).resolves.toEqual(hello.bytes);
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
    await expect(texts.read(object.link, blobs(object))).rejects.toThrow(`${other.link} is not a schema read here`);
  });

  it("refuse an object whose data does not fit its schema", async () => {
    const blob = new Blob(objectFormat.encode(new ObjectValue(plain.link, { body: "hello" })));
    await expect(texts.read(blob.link, new Map([[blob.link, blob]]))).rejects.toThrow(
      "the data does not fit its schema",
    );
  });

  it("refuse an object that links to one the reader gives no blob for, by an error that has that link", async () => {
    const reading = texts.read(echo.link, blobs(echo));
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: hello.link });
  });

  it("refuse a blob given for a link other than its own", async () => {
    await expect(texts.read(hello.link, new Map([[hello.link, echo]]))).rejects.toThrow(
      `the blob given for ${hello.link} is another blob`,
    );
  });

  it("refuse two implementations of one schema", () => {
    expect(() => new Implementations([plainText, { ...plainText }])).toThrow(
      `${plain.link} is given two implementations`,
    );
  });
});
