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
  async read(object) {
    const quoted = await texts.read(await readObject(object, object.data.quotes.link));
    return { link: object.link, text: `"${quoted.text}"` };
  },
};
const texts = new Implementations([plainText, quotedText]);

const hello = encodeObject(plain, { text: "hello" });
const echo = encodeObject(quote, { quotes: new LinkValue(hello) });
const echoOfLink = encodeObject(quote, { quotes: new LinkValue(hello.link) });
const blobs = (...objects: DataObject[]) => new Map(objects.map((object) => [object.link, object]));

describe("implementations", () => {
  it("read each object with the implementation of the schema it names", async () => {
    await expect(texts.read(hello)).resolves.toEqual({ link: hello.link, text: "hello" });
    await expect(texts.read(echo)).resolves.toEqual({ link: echo.link, text: '"hello"' });
  });

  it("read an object that a reader gives, whose implementation reads what it links to of that reader", async () => {
    const read = await readObject(blobs(hello, echoOfLink), echoOfLink.link);
    await expect(texts.read(read)).resolves.toEqual({ link: echo.link, text: '"hello"' });
  });

  it("give an implementation the object alone", () => {
    expectTypeOf(quotedText.read).parameters.toEqualTypeOf<[DataObject<typeof quote>]>();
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
    await expect(texts.read(new TaggedObject(blob))).rejects.toThrow("the data does not fit its schema");
  });

  it("refuse an object that links to one it reads no blob for, by an error that has that link", async () => {
    const reading = texts.read(echoOfLink);
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: hello.link });
  });

  it("refuse two implementations of one schema", () => {
    expect(() => new Implementations([plainText, { ...plainText }])).toThrow(
      `${plain.link} is given two implementations`,
    );
  });
});
