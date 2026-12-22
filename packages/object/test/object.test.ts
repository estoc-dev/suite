import { createHash } from "node:crypto";
import { hexToBytes } from "@noble/hashes/utils.js";
import { assert, describe, expect, expectTypeOf, it, test } from "vitest";
import {
  AbsentBlob,
  type BareLink,
  Blob,
  Closure,
  ClosureSource,
  checkObject,
  DataObject,
  DecodedObject,
  encodeObject,
  encodeSchema,
  hasObjectTag,
  type Link,
  type LinkItem,
  MalformedObject,
  ObjectValue,
  objectFitting,
  objectFormat,
  objectNaming,
  type Reader,
  Reference,
  readObject,
  SchemaObject,
  schemaRoot,
  setOf,
  TaggedObject,
  tryDecodeObject,
  type ValueMap,
} from "../src/index.ts";
import { documentHolding, schemaTaking } from "./documents.ts";

const loginDocument = documentHolding("Login", "audience", "nonce");
const login = encodeSchema(loginDocument);
const texts = schemaTaking("audience", "nonce");
const everyKind = encodeSchema({
  title: "Every Kind",
  fields: {
    array: { type: "array", items: { type: "string" } },
    set: { type: "set", items: { type: "integer" } },
    link: { type: "link" },
    bytes: { type: "bytes" },
    integer: { type: "integer" },
    string: { type: "string" },
    boolean: { type: "boolean" },
  },
});
const namedSchema = encodeSchema({
  title: "Named Schema",
  fields: { $schema: { type: "string" }, schema: { type: "link" } },
});
const greeting = { audience: "https://app.estoc.dev", nonce: "6f1c" };
const sourceHolding = (...blobs: Blob[]) => new ClosureSource([new Map(blobs.map((blob) => [blob.link, blob]))], []);
const readerOf = (...blobs: Blob[]): Reader => {
  const held = new Map<Link<unknown>, Blob>(blobs.map((blob) => [blob.link, blob]));
  return { get: async (link) => held.get(link) };
};
const sourceReading = (...blobs: Blob[]) => new ClosureSource([], [readerOf(...blobs)]);
const bytesOfObject = (schema: SchemaObject, data: ValueMap) =>
  new Blob(objectFormat.encode(new ObjectValue(schema.link, data)));
const readingNothing = (blob: Blob) => new TaggedObject(blob, sourceHolding());
const malformed: [string, Blob][] = [
  ["of no bytes", new Blob(new Uint8Array())],
  ["that is a map under no tag", new Blob(hexToBytes("a0"))],
  ["that is a link alone", new Blob(hexToBytes(`da656f66215820${texts.link.slice("sha256:".length)}`))],
  ["written in JSON", new Blob(new TextEncoder().encode(`{"$schema":{"$link":"${texts.link}"},"v":1}`))],
];

describe("an object", () => {
  it.each<[string, SchemaObject, DataObject["data"]]>([
    ["fields", login, greeting],
    [
      "fields of every kind",
      everyKind,
      {
        array: ["two", "one"],
        set: [1, 2],
        link: Reference.fromBlob(login),
        bytes: Uint8Array.of(1),
        integer: 3,
        string: "hello",
        boolean: true,
      },
    ],
    ["no fields", texts, {}],
    [
      "a field of any name, as it keeps none for its schema",
      namedSchema,
      { $schema: "note", schema: Reference.fromBlob(login) },
    ],
  ])("holding %s reads back with the same link", (_, schema, data) => {
    const object = encodeObject(schema, data);
    const read = new DataObject(object, schema);
    expect(read.data).toEqual(data);
    expect(read.link).toBe(object.link);
    expect(read.schema).toBe(schema);
  });

  it("is linked by the SHA-256 of its bytes", () => {
    const object = encodeObject(login, greeting);
    expect(object.link).toBe(`sha256:${createHash("sha256").update(object.bytes).digest("hex")}`);
  });

  it("under another schema is another object", () => {
    expect(encodeObject(texts, greeting).link).not.toBe(encodeObject(login, greeting).link);
  });

  it("is refused when its data does not fit its schema", () => {
    expect(() => encodeObject(login, { audience: "https://app.estoc.dev" })).toThrow();
  });

  it("takes no data that leaves out a field of its schema, which the compiler checks", () => {
    const typedLogin = encodeSchema({
      title: "Login",
      fields: { audience: { type: "string" }, nonce: { type: "string" } },
    });
    const dataWithoutNonce = { audience: "https://app.estoc.dev" };
    // @ts-expect-error: the schema holds `nonce`, which this data leaves out.
    expect(() => encodeObject(typedLogin, dataWithoutNonce)).toThrow('["nonce"]: left out');
  });

  it("has in its type a value that may be left out under a field read of the bytes of a schema, which the compiler checks", () => {
    const audience = new SchemaObject(login).fields.audience;
    assert(audience?.type === "string");
    const audienceRead = encodeSchema({ title: "Audience", fields: { audience } });
    const { data } = encodeObject(audienceRead, { audience: "https://app.estoc.dev" });
    // @ts-expect-error: the type of the field tells not whether the object holds it.
    const audienceHeld: string = data.audience;
    expect(audienceHeld).toBe("https://app.estoc.dev");
  });

  it("takes no link to anything for a field whose link is to one kind, which the compiler checks", () => {
    const receipt: SchemaObject<{
      readonly title: "Receipt";
      readonly fields: { readonly login: LinkItem<SchemaObject> };
    }> = new SchemaObject(encodeSchema({ title: "Receipt", fields: { login: { type: "link" } } }));
    const anything = new Blob(Uint8Array.of(1));
    encodeObject(receipt, { login: Reference.fromBlob(login) });
    // @ts-expect-error: the link of `login` is typed to a schema.
    encodeObject(receipt, { login: Reference.fromBlob(anything) });
  });

  it("is refused when read with a schema other than its own, even one its data fits", () => {
    expect(() => new DataObject(encodeObject(login, greeting), texts)).toThrow();
  });

  it.each(malformed)("is refused %s", (_, blob) => {
    expect(() => new TaggedObject(blob, sourceHolding())).toThrow();
  });
});

describe("what a blob decodes to", () => {
  it("is the same however the blob is read", async () => {
    const data = { ...greeting, nonce: "read three ways" };
    const blob = bytesOfObject(login, data);
    const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
    const pointing = encodeObject(pointer, {
      to: Reference.fromBlob(new TaggedObject(blob, sourceHolding(login, schemaRoot))),
    });
    expect(tryDecodeObject(blob)?.type).toBe(login.link);
    expect(new DataObject(readingNothing(blob), login).data).toEqual(data);
    expect(new DataObject(await readObject(pointing.data.to), login).data).toEqual(data);
  });

  test("a blob whose data does not fit its schema is refused each time it is read", () => {
    const object = readingNothing(bytesOfObject(login, { audience: 1 }));
    expect(() => new DataObject(object, login)).toThrow(/does not fit its schema/);
    expect(() => new DataObject(object, login)).toThrow(/does not fit its schema/);
  });
});

describe("a decoded object", () => {
  it("is read without the schema its type names, whether or not the data fits it", () => {
    expect(new DecodedObject(new Blob(encodeObject(login, greeting).bytes)).type).toBe(login.link);
    expect(new DecodedObject(bytesOfObject(login, { v: 1 })).type).toBe(login.link);
  });

  it.each(malformed)("is not read from a blob %s", (_, blob) => {
    expect(() => new DecodedObject(blob)).toThrow();
    expect(tryDecodeObject(blob)).toBeUndefined();
  });

  it("is read from data that is not a map, though no schema reads it", () => {
    const blob = new Blob(hexToBytes(`da656f663f82da656f66215820${login.link.slice("sha256:".length)}f93c00`));
    const object = readingNothing(blob);
    expect(new DecodedObject(blob).links).toEqual([login.link]);
    expect(() => new DataObject(object, login)).toThrow(/map of its fields/);
    expect(objectFitting(object, login)).toBeUndefined();
  });

  it("has as its links its type and then each link in its data", () => {
    const object = encodeObject(namedSchema, { $schema: "named", schema: Reference.fromBlob(login) });
    expect(new DecodedObject(new Blob(object.bytes)).links).toEqual([namedSchema.link, login.link]);
  });

  it("is the object itself where it is asked of one", () => {
    const object = encodeObject(login, greeting);
    expect(tryDecodeObject(object)).toBe(object);
  });
});

describe("a tagged object", () => {
  it("has its data read as fields by the schema its type names alone", () => {
    const object = readingNothing(encodeObject(login, greeting));
    expect(() => new DataObject(object, texts)).toThrow(`the object is written to ${login.link}, not to ${texts.link}`);
  });

  it.each(malformed)("is given as malformed, with its blob and why, when checked of a blob %s", (_, blob) => {
    const malformedObject = checkObject(blob);
    assert.instanceOf(malformedObject, MalformedObject);
    expect(malformedObject.blob).toBe(blob);
    expect(() => new DecodedObject(blob)).toThrow(malformedObject.reason);
  });

  it("is given as it is when checked", () => {
    const object = encodeObject(login, greeting);
    expect(checkObject(object)).toBe(object);
  });

  it("is refused when checked of bytes that are an object and read nothing of what it links to", () => {
    const { bytes, link } = encodeObject(login, greeting);
    expect(() => checkObject(new Blob(bytes))).toThrow(`${link} is an object, and is given as bytes`);
    expect(() => objectFitting(new Blob(bytes), login)).toThrow(`${link} is an object, and is given as bytes`);
  });
});

describe("a reference made of a blob", () => {
  const object = encodeObject(login, greeting);

  it("has the link of the blob", () => {
    expect(Reference.fromBlob(object).link).toBe(object.link);
  });

  it("is, to the compiler, a reference to what the link of the blob is to", () => {
    const photo = new Blob(Uint8Array.of(1));
    expectTypeOf(Reference.fromBlob(object)).toEqualTypeOf<Reference<typeof object>>();
    expectTypeOf(Reference.fromBlob(photo)).toEqualTypeOf<Reference<unknown>>();
  });

  it("is refused of bytes that are an object and read nothing of what it links to", () => {
    expect(() => Reference.fromBlob(new Blob(object.bytes))).toThrow(
      `${object.link} is an object, and is given as bytes`,
    );
    expect(() => Reference.fromBlob(new DecodedObject(new Blob(object.bytes)))).toThrow(
      `${object.link} is an object, and is given as bytes`,
    );
  });

  it.each(malformed)("is made of a blob %s", (_, blob) => {
    expect(Reference.fromBlob(blob).link).toBe(blob.link);
  });
});

describe("a reference", () => {
  it("requires more than its public members to satisfy the compiler", () => {
    expectTypeOf<Pick<Reference<unknown>, keyof Reference<unknown>>>().not.toExtend<Reference<unknown>>();
  });

  it("is not, to the compiler, what a link alone is", () => {
    expectTypeOf<BareLink>().not.toExtend<Reference<unknown>>();
  });
});

describe("what an object links to", () => {
  const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
  const pair = encodeSchema({ title: "Pair", fields: { a: { type: "link" }, b: { type: "link" } } });
  const photo = new Blob(Uint8Array.of(0x89, 0x50, 0x4e, 0x47));
  const inner = encodeObject(pointer, { to: Reference.fromBlob(photo) });
  const outer = encodeObject(pointer, { to: Reference.fromBlob(inner) });
  const sourceReadingBytes = (...blobs: Blob[]) => sourceReading(...blobs.map((blob) => new Blob(blob.bytes)));

  it("is read of an object encoded with references made of blobs, and of each object among them in turn, with nothing else given", async () => {
    const innerRead = await outer.readLinkedBlob(inner.link);
    expect(innerRead.link).toBe(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
  });

  it("holds the schema that an object is encoded with, and the schema root where the object is a schema", async () => {
    const schemaRead = await outer.readLinkedBlob(pointer.link);
    expect(schemaRead.link).toBe(pointer.link);
    assert.instanceOf(schemaRead, TaggedObject);
    expect(await schemaRead.readLinkedBlob(schemaRoot.link)).toBe(schemaRoot);
    expect(await pointer.readLinkedBlob(schemaRoot.link)).toBe(schemaRoot);
    const schemaOfBytes = new SchemaObject(new Blob(pointer.bytes));
    expect(await schemaOfBytes.readLinkedBlob(schemaRoot.link)).toBe(schemaRoot);
  });

  it("is read by an object made of another as that one reads it", async () => {
    const innerRead = await new DataObject(outer, pointer).readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
  });

  it.each([
    ["first", { a: Reference.fromBlob(inner), b: Reference.fromBlob(readingNothing(inner)) }],
    ["last", { b: Reference.fromBlob(readingNothing(inner)), a: Reference.fromBlob(inner) }],
  ])(
    "is read through a blob that two fields link to, where the field written %s holds what the blob links to",
    async (_, data) => {
      const innerRead = await encodeObject(pair, data).readLinkedBlob(inner.link);
      assert.instanceOf(innerRead, TaggedObject);
      expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
    },
  );

  it("is read through two objects of one link that each read one of the two blobs they link to", async () => {
    const [left, right] = [new Blob(Uint8Array.of(1)), new Blob(Uint8Array.of(2))];
    const holdingBoth = encodeObject(pair, { a: Reference.fromBlob(left), b: Reference.fromBlob(right) });
    const holdingLeft = new TaggedObject(holdingBoth, sourceHolding(left));
    const holdingRight = new TaggedObject(holdingBoth, sourceHolding(right));
    const both = encodeObject(pair, { a: Reference.fromBlob(holdingLeft), b: Reference.fromBlob(holdingRight) });
    const read = await both.readLinkedBlob(holdingBoth.link);
    assert.instanceOf(read, TaggedObject);
    expect(await read.readLinkedBlob(left.link)).toBe(left);
    expect(await read.readLinkedBlob(right.link)).toBe(right);
  });

  it("is refused for a link that the object does not link to", async () => {
    await expect(outer.readLinkedBlob(photo.link)).rejects.toThrow(`${outer.link} does not link to ${photo.link}`);
  });

  it("is given of the blobs in hand where they hold it, and otherwise asked for of each reader in turn", async () => {
    const [left, right] = [new Blob(Uint8Array.of(1)), new Blob(Uint8Array.of(2))];
    const holdingBoth = encodeObject(pair, { a: Reference.fromBlob(left), b: Reference.fromBlob(right) });
    const asked: [reader: string, link: Link<unknown>][] = [];
    const readerNamed = (name: string, reader: Reader): Reader => ({
      get(link) {
        asked.push([name, link]);
        return reader.get(link);
      },
    });
    const read = new TaggedObject(
      holdingBoth,
      new ClosureSource(
        [new Map([[left.link, left]])],
        [readerNamed("first", readerOf()), readerNamed("second", readerOf(left, right))],
      ),
    );
    expect(await read.readLinkedBlob(left.link)).toBe(left);
    expect(asked).toEqual([]);
    expect(await read.readLinkedBlob(right.link)).toBe(right);
    expect(asked).toEqual([
      ["first", right.link],
      ["second", right.link],
    ]);
  });

  it("is given by the field whose reference is made of the blob, though a field before it asks a reader that fails", async () => {
    const failing: Reader = {
      async get() {
        throw new Error("the reader is closed");
      },
    };
    const both = encodeObject(pair, {
      a: new Reference(photo.link, new ClosureSource([], [failing])),
      b: Reference.fromBlob(photo),
    });
    expect(await both.readLinkedBlob(photo.link)).toBe(photo);
  });

  it("is refused where the blob in hand, or the one that a reader gives, is not the one linked to", async () => {
    const refusal = `the blob given for ${inner.link} is another blob`;
    const inHand = new TaggedObject(outer, new ClosureSource([new Map([[inner.link, photo]])], []));
    await expect(inHand.readLinkedBlob(inner.link)).rejects.toThrow(refusal);
    const read = new TaggedObject(outer, new ClosureSource([], [{ get: async () => photo }]));
    await expect(read.readLinkedBlob(inner.link)).rejects.toThrow(refusal);
  });

  it("is absent of an object made with no blob in hand and no reader, by an error that has the link", async () => {
    const reading = readingNothing(outer).readLinkedBlob(inner.link);
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: inner.link });
  });

  it("is absent past an object that reads nothing, where nothing else held gives it", async () => {
    const innerRead = await encodeObject(pointer, { to: Reference.fromBlob(readingNothing(inner)) }).readLinkedBlob(
      inner.link,
    );
    assert.instanceOf(innerRead, TaggedObject);
    await expect(innerRead.readLinkedBlob(photo.link)).rejects.toThrow(AbsentBlob);
  });

  it("is read of the reader of an object, and of that reader by each object among them in turn", async () => {
    const outerRead = new TaggedObject(outer, sourceReadingBytes(outer, inner, photo, pointer, schemaRoot));
    const innerRead = await outerRead.readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect((await innerRead.readLinkedBlob(photo.link)).bytes).toEqual(photo.bytes);
    const schemaRead = await innerRead.readLinkedBlob(pointer.link);
    assert.instanceOf(schemaRead, TaggedObject);
    expect((await schemaRead.readLinkedBlob(schemaRoot.link)).link).toBe(schemaRoot.link);
  });

  it("is read of the reader of an object, whatever the objects that the reader gives read themselves", async () => {
    const outerRead = new TaggedObject(outer, sourceReading(readingNothing(inner), photo));
    const innerRead = await outerRead.readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
  });

  it("is read of a reader that holds a part of the closure, and absent at the link the reader gives no blob for", async () => {
    const outerRead = new DataObject(new TaggedObject(outer, sourceReadingBytes(outer, inner)), pointer);
    expect(outerRead.data.to.link).toBe(inner.link);
    const innerRead = await outerRead.readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    const reading = innerRead.readLinkedBlob(photo.link);
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: photo.link });
  });

  it("is read through the data of the object that links to it, and reads what it links to as that object does", async () => {
    const innerRead = await readObject(outer.data.to);
    expect(innerRead.type).toBe(pointer.link);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
    const outerOfReader = new DataObject(
      new TaggedObject(outer, sourceReadingBytes(outer, inner, photo, pointer, schemaRoot)),
      pointer,
    );
    const innerOfReader = await readObject(outerOfReader.data.to);
    expect((await innerOfReader.readLinkedBlob(photo.link)).bytes).toEqual(photo.bytes);
  });

  it("is refused through the data where the blob is no object", async () => {
    await expect(readObject(inner.data.to)).rejects.toThrow(
      `${photo.link} is not an object: the bytes are not a CBOR sequence`,
    );
  });

  it("is refused through the data where the reference reads no blob", async () => {
    await expect(readObject(new Reference(inner.link, sourceReading()))).rejects.toThrow(AbsentBlob);
  });
});

test("the source of a closure takes no reader as blobs in hand, nor blobs in hand as a reader, which the compiler checks", () => {
  // @ts-expect-error: a reader has to be asked for a blob, so what it gives is not in hand.
  new ClosureSource([readerOf()], []);
  // @ts-expect-error: a map has its blobs in hand, so it is not asked for them as a reader is.
  new ClosureSource([], [new Map<Link<unknown>, Blob>()]);
});

describe("what a reference reads", () => {
  const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
  const pair = encodeSchema({ title: "Pair", fields: { a: { type: "link" }, b: { type: "link" } } });
  const [left, right] = [new Blob(Uint8Array.of(1)), new Blob(Uint8Array.of(2))];
  const inner = encodeObject(pair, { a: Reference.fromBlob(left), b: Reference.fromBlob(right) });
  const outer = encodeObject(pointer, { to: Reference.fromBlob(inner) });

  it("is the blob it is made of", async () => {
    expect(await Reference.fromBlob(left).read()).toBe(left);
  });

  it("is the object it is made of, as one that reads what it links to", async () => {
    const innerRead = await Reference.fromBlob(inner).read();
    assert.instanceOf(innerRead, TaggedObject);
    expect(innerRead.link).toBe(inner.link);
    expect(await innerRead.readLinkedBlob(left.link)).toBe(left);
  });

  it("is what the reader it is given holds, read of that reader in turn", async () => {
    const innerRead = await new Reference(inner.link, sourceReading(new Blob(inner.bytes), left)).read();
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(left.link)).toBe(left);
  });

  it("is what the object reads, where the reference is read of the data of the object", async () => {
    const outerRead = new DataObject(new TaggedObject(outer, sourceHolding(inner, left)), pointer);
    const innerRead = await outerRead.data.to.read();
    assert.instanceOf(innerRead, TaggedObject);
    const { a, b } = new DataObject(innerRead, pair).data;
    expect(await a.read()).toBe(left);
    await expect(b.read()).rejects.toThrow(AbsentBlob);
  });

  it("is what either of two references of one link reads, where a set holds them as one member", async () => {
    const holdingLeft = Reference.fromBlob(new TaggedObject(inner, sourceHolding(left)));
    const holdingRight = Reference.fromBlob(new TaggedObject(inner, sourceHolding(right)));
    const [member, ...rest] = setOf([holdingLeft, holdingRight]);
    assert.exists(member);
    expect(rest).toEqual([]);
    const innerRead = await member.read();
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(left.link)).toBe(left);
    expect(await innerRead.readLinkedBlob(right.link)).toBe(right);
  });

  it("is an object and what it links to, where a set merges a reference that reads the object with one that reads the blobs it links to", async () => {
    const outerOfReader = (...blobs: Blob[]) =>
      new DataObject(new TaggedObject(outer, sourceHolding(...blobs)), pointer);
    const holdingInner = outerOfReader(inner).data.to;
    const holdingLinked = outerOfReader(left, right).data.to;
    await expect(new DataObject(await readObject(holdingInner), pair).data.a.read()).rejects.toThrow(AbsentBlob);
    await expect(readObject(holdingLinked)).rejects.toThrow(AbsentBlob);
    const [member, ...rest] = setOf([holdingInner, holdingLinked]);
    assert.exists(member);
    expect(rest).toEqual([]);
    const { a, b } = new DataObject(await readObject(member), pair).data;
    expect(await a.read()).toBe(left);
    expect(await b.read()).toBe(right);
  });

  it("is absent where its reader gives no blob, by an error that has the link", async () => {
    const reading = new Reference(left.link, sourceReading()).read();
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: left.link });
  });
});

describe("the links read of the data of an object", () => {
  const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
  const photo = new Blob(Uint8Array.of(0x89, 0x50, 0x4e, 0x47));
  const inner = encodeObject(pointer, { to: Reference.fromBlob(photo) });
  const outer = encodeObject(pointer, { to: Reference.fromBlob(inner) });

  it("read what the object reads, so data written again holds what it held", async () => {
    const written = encodeObject(pointer, { to: outer.data.to });
    expect(written.link).toBe(outer.link);
    expect(new Set((await Closure.readFrom(written)).blobs.keys())).toEqual(
      new Set([outer, inner, photo, pointer, schemaRoot].map(({ link }) => link)),
    );
  });

  it("read what the object was read of, where the object is read of a reader", async () => {
    const outerRead = new DataObject(
      new TaggedObject(new Blob(outer.bytes), sourceReading(inner, photo, pointer, schemaRoot)),
      pointer,
    );
    const written = encodeObject(pointer, { to: outerRead.data.to });
    const innerRead = await written.readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
  });

  it("read nothing where the object does, by an error that has the link", async () => {
    const written = encodeObject(pointer, { to: new DataObject(readingNothing(outer), pointer).data.to });
    const reading = written.readLinkedBlob(inner.link);
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: inner.link });
  });
});

describe("the tag of an object", () => {
  const tagged = (hex: string) => new Blob(hexToBytes(`da656f663f${hex}`));

  it("starts the blob of an object", () => {
    expect(hasObjectTag(encodeObject(login, greeting))).toBe(true);
  });

  it.each([
    ["holds no type", tagged("80")],
    ["is cut short", tagged("82")],
    ["is followed by another item", new Blob(Uint8Array.of(...encodeObject(login, greeting).bytes, 0))],
  ])("starts a blob that is malformed, as what is under it %s", (_, blob) => {
    expect(hasObjectTag(blob)).toBe(true);
    expect(checkObject(blob)).toBeInstanceOf(MalformedObject);
  });

  it.each([...malformed, ["that is the number of the tag under no tag", new Blob(hexToBytes("1a656f663f"))] as const])(
    "does not start a blob %s",
    (_, blob) => {
      expect(hasObjectTag(blob)).toBe(false);
    },
  );
});

describe("the object that names a schema", () => {
  it("is the object where the blob names the schema, and none where it names another", () => {
    const object = encodeObject(login, greeting);
    expect(objectNaming(object, login)).toEqual(object);
    expect(objectNaming(object, texts)).toBeUndefined();
  });

  it.each(malformed)("is none of a blob %s", (_, blob) => {
    expect(objectNaming(blob, login)).toBeUndefined();
  });

  it("is refused where the blob names the schema and its data does not fit it", () => {
    const object = readingNothing(bytesOfObject(login, { v: 1 }));
    expect(() => objectNaming(object, login)).toThrow("does not fit its schema");
  });
});

describe("the object that fits a schema", () => {
  it("is the object where the blob names the schema and fits it, and none where it names another", () => {
    const object = encodeObject(login, greeting);
    expect(objectFitting(object, login)).toEqual(object);
    expect(objectFitting(object, texts)).toBeUndefined();
  });

  it.each(malformed)("is none of a blob %s", (_, blob) => {
    expect(objectFitting(blob, login)).toBeUndefined();
  });

  it("is none where the blob names the schema and its data does not fit it", () => {
    const object = readingNothing(bytesOfObject(login, { v: 1 }));
    expect(objectFitting(object, login)).toBeUndefined();
  });
});

test("an object read with a schema decoded from the same bytes keeps its link", () => {
  const object = encodeObject(login, greeting);
  const schema = new SchemaObject(new Blob(login.bytes));
  expect(new DataObject(object, schema).link).toBe(object.link);
});
