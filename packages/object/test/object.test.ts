import { createHash } from "node:crypto";
import { hexToBytes } from "@noble/hashes/utils.js";
import { assert, describe, expect, expectTypeOf, it, test } from "vitest";
import {
  AbsentBlob,
  type BareLink,
  type Blob,
  Closure,
  checkObject,
  DataObject,
  DecodedObject,
  decodeBlob,
  ExtendedScope,
  encodeObject,
  encodeSchema,
  hasObjectTag,
  type LinkItem,
  MalformedObject,
  ObjectValue,
  objectFitting,
  objectFormat,
  objectNaming,
  Reference,
  readObject,
  SchemaObject,
  type Scope,
  schemaRoot,
  setOf,
  TaggedObject,
  type ValueMap,
} from "../src/index.ts";
import { documentHolding, schemaTaking } from "./documents.ts";

const noBlobs: Scope = { get: async () => undefined };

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
const scopeOf = (...blobs: Blob[]) => new ExtendedScope(noBlobs, blobs);
const encodeUncheckedObject = (schema: SchemaObject, data: ValueMap) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(schema.link, data)));
const readingNothing = (blob: DecodedObject) => new TaggedObject(blob, scopeOf());
const scopeNotAsked: Scope = {
  async get(link) {
    throw new Error(`${link} is asked of the scope`);
  },
};
const malformed: [string, Blob][] = [
  ["of no bytes", decodeBlob(new Uint8Array())],
  ["that is a map under no tag", decodeBlob(hexToBytes("a0"))],
  ["that is a link alone", decodeBlob(hexToBytes(`da656f66215820${texts.link.slice("sha256:".length)}`))],
  ["written in JSON", decodeBlob(new TextEncoder().encode(`{"$schema":{"$link":"${texts.link}"},"v":1}`))],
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
    const anything = decodeBlob(Uint8Array.of(1));
    encodeObject(receipt, { login: Reference.fromBlob(login) });
    // @ts-expect-error: the link of `login` is typed to a schema.
    encodeObject(receipt, { login: Reference.fromBlob(anything) });
  });

  it("is refused when read with a schema other than its own, even one its data fits", () => {
    expect(() => new DataObject(encodeObject(login, greeting), texts)).toThrow();
  });
});

describe("what a blob decodes to", () => {
  it("is the same however the blob is read", async () => {
    const data = { ...greeting, nonce: "read three ways" };
    const blob = encodeUncheckedObject(login, data);
    const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
    const pointing = encodeObject(pointer, {
      to: Reference.fromBlob(new TaggedObject(blob, scopeOf(login, schemaRoot))),
    });
    expect(blob.type).toBe(login.link);
    expect(new DataObject(readingNothing(blob), login).data).toEqual(data);
    expect(new DataObject(await readObject(pointing.data.to), login).data).toEqual(data);
  });

  test("a blob whose data does not fit its schema is refused each time it is read", () => {
    const object = readingNothing(encodeUncheckedObject(login, { audience: 1 }));
    expect(() => new DataObject(object, login)).toThrow(/does not fit its schema/);
    expect(() => new DataObject(object, login)).toThrow(/does not fit its schema/);
  });
});

describe("a decoded object", () => {
  it("is read without the schema its type names, whether or not the data fits it", () => {
    expect(new DecodedObject(encodeObject(login, greeting).bytes).type).toBe(login.link);
    expect(encodeUncheckedObject(login, { v: 1 }).type).toBe(login.link);
  });

  it.each(malformed)("is not read from a blob %s", (_, blob) => {
    expect(() => new DecodedObject(blob.bytes)).toThrow();
  });

  it("is read from data that is not a map, though no schema reads it", () => {
    const blob = new DecodedObject(hexToBytes(`da656f663f82da656f66215820${login.link.slice("sha256:".length)}f93c00`));
    const object = readingNothing(blob);
    expect(blob.links).toEqual([login.link]);
    expect(() => new DataObject(object, login)).toThrow(/map of its fields/);
    expect(objectFitting(object, login)).toBeUndefined();
  });

  it("has as its links its type and then each link in its data", () => {
    const object = encodeObject(namedSchema, { $schema: "named", schema: Reference.fromBlob(login) });
    expect(new DecodedObject(object.bytes).links).toEqual([namedSchema.link, login.link]);
  });
});

describe("the blob decoded of bytes", () => {
  it("is a decoded object that reads nothing of what it links to, where the bytes are an object", () => {
    const blob = decodeBlob(encodeObject(login, greeting).bytes);
    assert.instanceOf(blob, DecodedObject);
    expect(blob).not.toBeInstanceOf(TaggedObject);
    expect(blob.type).toBe(login.link);
  });

  it.each(malformed)("is no decoded object where the bytes are those of a blob %s", (_, { bytes, link }) => {
    const blob = decodeBlob(bytes);
    expect(blob).not.toBeInstanceOf(DecodedObject);
    expect(blob.link).toBe(link);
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
    expect(() => new DecodedObject(blob.bytes)).toThrow(malformedObject.reason);
  });

  it("is given as it is when checked", () => {
    const object = encodeObject(login, greeting);
    expect(checkObject(object)).toBe(object);
  });

  it("is refused when checked of bytes that are an object and read nothing of what it links to", () => {
    const { bytes, link } = encodeObject(login, greeting);
    expect(() => checkObject(decodeBlob(bytes))).toThrow(`${link} is an object, and is given as bytes`);
    expect(() => objectFitting(decodeBlob(bytes), login)).toThrow(`${link} is an object, and is given as bytes`);
  });
});

describe("a reference made of a blob", () => {
  const object = encodeObject(login, greeting);

  it("has the link of the blob", () => {
    expect(Reference.fromBlob(object).link).toBe(object.link);
  });

  it("is, to the compiler, a reference to what the link of the blob is to", () => {
    const photo = decodeBlob(Uint8Array.of(1));
    expectTypeOf(Reference.fromBlob(object)).toEqualTypeOf<Reference<typeof object>>();
    expectTypeOf(Reference.fromBlob(photo)).toEqualTypeOf<Reference<unknown>>();
  });

  it("is refused of bytes that are an object and read nothing of what it links to", () => {
    expect(() => Reference.fromBlob(decodeBlob(object.bytes))).toThrow(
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
  const photo = decodeBlob(Uint8Array.of(0x89, 0x50, 0x4e, 0x47));
  const inner = encodeObject(pointer, { to: Reference.fromBlob(photo) });
  const outer = encodeObject(pointer, { to: Reference.fromBlob(inner) });
  const scopeOfBlobsReadAgain = (...blobs: Blob[]) => scopeOf(...blobs.map((blob) => decodeBlob(blob.bytes)));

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
    const schemaOfBytes = new SchemaObject(new DecodedObject(pointer.bytes));
    expect(await schemaOfBytes.readLinkedBlob(schemaRoot.link)).toBe(schemaRoot);
  });

  it("holds the schema that an object is read by, where the object it is made of reads nothing", async () => {
    const outerRead = new DataObject(readingNothing(new DecodedObject(outer.bytes)), pointer);
    const schemaRead = await outerRead.readLinkedBlob(pointer.link);
    expect(schemaRead.link).toBe(pointer.link);
    assert.instanceOf(schemaRead, TaggedObject);
    expect(await schemaRead.readLinkedBlob(schemaRoot.link)).toBe(schemaRoot);
    await expect(outerRead.readLinkedBlob(inner.link)).rejects.toThrow(AbsentBlob);
    await expect(outerRead.data.to.read()).rejects.toThrow(AbsentBlob);
  });

  it("is read by an object made of another as that one reads it", async () => {
    const innerRead = await new DataObject(outer, pointer).readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
  });

  it("is read of the blob that a reference is made of, and the scope of a later reference to the same link is not asked", async () => {
    const holdingInner = encodeObject(pair, {
      a: Reference.fromBlob(inner),
      b: new Reference(inner.link, scopeNotAsked),
    });
    const innerRead = await holdingInner.readLinkedBlob(inner.link);
    expect(innerRead.link).toBe(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
  });

  it("is read of the scope of the field that links to it, where two fields read of two scopes", async () => {
    const text = decodeBlob(new TextEncoder().encode("a caption"));
    const captioned = encodeObject(pair, {
      a: new Reference(inner.link, scopeOfBlobsReadAgain(inner, photo, pointer, schemaRoot)),
      b: new Reference(text.link, scopeOf(text)),
    });
    const innerRead = await captioned.readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect((await innerRead.readLinkedBlob(photo.link)).bytes).toEqual(photo.bytes);
    expect(await captioned.readLinkedBlob(text.link)).toBe(text);
  });

  it("is what the reference of the field that links to it reads, where the scope of an earlier field gives another object for the link", async () => {
    const innerReadingNothing = readingNothing(inner);
    const holdingBoth = encodeObject(pair, {
      a: new Reference(photo.link, scopeOf(photo, innerReadingNothing)),
      b: Reference.fromBlob(inner),
    });
    expect(await holdingBoth.readLinkedBlob(inner.link)).toBe(inner);
    expect(await holdingBoth.data.b.read()).toBe(inner);
    expect(await holdingBoth.data.a.read()).toBe(photo);
  });

  it.each([
    ["first", (atHand: Blob, ofScope: Blob) => ({ a: Reference.fromBlob(atHand), b: Reference.fromBlob(ofScope) })],
    ["last", (atHand: Blob, ofScope: Blob) => ({ a: Reference.fromBlob(ofScope), b: Reference.fromBlob(atHand) })],
  ])(
    "is read through a blob that two fields link to, where the field written %s gives the blob as one that has it at hand and the other as one that reads it of a scope",
    async (_, dataOf) => {
      const data = dataOf(inner, new TaggedObject(inner, scopeOf(photo, pointer, schemaRoot)));
      const innerRead = await encodeObject(pair, data).readLinkedBlob(inner.link);
      assert.instanceOf(innerRead, TaggedObject);
      expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
    },
  );

  it("is refused for a link that the object does not link to", async () => {
    await expect(outer.readLinkedBlob(photo.link)).rejects.toThrow(`${outer.link} does not link to ${photo.link}`);
  });

  it("is absent of an object made of a scope that gives nothing, by an error that has the link", async () => {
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

  it("is read of the scope of an object, and of that scope by each object among them in turn", async () => {
    const outerRead = new TaggedObject(outer, scopeOfBlobsReadAgain(outer, inner, photo, pointer, schemaRoot));
    const innerRead = await outerRead.readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect((await innerRead.readLinkedBlob(photo.link)).bytes).toEqual(photo.bytes);
    const schemaRead = await innerRead.readLinkedBlob(pointer.link);
    assert.instanceOf(schemaRead, TaggedObject);
    expect((await schemaRead.readLinkedBlob(schemaRoot.link)).link).toBe(schemaRoot.link);
  });

  it("is the object that the scope gives, where the scope gives one that reads a scope of its own", async () => {
    const innerReadingNothing = readingNothing(inner);
    const outerRead = new TaggedObject(outer, scopeOf(innerReadingNothing, photo, pointer, schemaRoot));
    expect(await outerRead.readLinkedBlob(inner.link)).toBe(innerReadingNothing);
    await expect(innerReadingNothing.readLinkedBlob(photo.link)).rejects.toThrow(AbsentBlob);
  });

  it("is read of a scope that holds a part of the closure, and absent at the link the scope gives no blob for", async () => {
    const outerRead = new DataObject(new TaggedObject(outer, scopeOfBlobsReadAgain(outer, inner)), pointer);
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
    const outerOfScope = new DataObject(
      new TaggedObject(outer, scopeOfBlobsReadAgain(outer, inner, photo, pointer, schemaRoot)),
      pointer,
    );
    const innerOfScope = await readObject(outerOfScope.data.to);
    expect((await innerOfScope.readLinkedBlob(photo.link)).bytes).toEqual(photo.bytes);
  });

  it("is refused through the data where the blob is no object", async () => {
    await expect(readObject(inner.data.to)).rejects.toThrow(
      `${photo.link} is not an object: the bytes are not a CBOR sequence`,
    );
  });

  it("is refused through the data where the reference reads no blob", async () => {
    await expect(readObject(new Reference(inner.link, scopeOf()))).rejects.toThrow(AbsentBlob);
  });
});

describe("what a reference reads", () => {
  const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
  const pair = encodeSchema({ title: "Pair", fields: { a: { type: "link" }, b: { type: "link" } } });
  const [left, right] = [decodeBlob(Uint8Array.of(1)), decodeBlob(Uint8Array.of(2))];
  const inner = encodeObject(pair, { a: Reference.fromBlob(left), b: Reference.fromBlob(right) });
  const outer = encodeObject(pointer, { to: Reference.fromBlob(inner) });

  it("is the blob it is made of", async () => {
    expect(await Reference.fromBlob(left).read()).toBe(left);
  });

  it("is the object it is made of, with the schema and the data that the object is read by", async () => {
    expect(await Reference.fromBlob(inner).read()).toBe(inner);
    expect(await outer.data.to.read()).toBe(inner);
  });

  it("is the object read of the scope it is given, where that scope gives the bytes of an object", async () => {
    const scope = scopeOf(decodeBlob(inner.bytes), left, right, pair, schemaRoot);
    const innerRead = await new Reference(inner.link, scope).read();
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(left.link)).toBe(left);
  });

  it("is what the object reads, where the reference is read of the data of the object", async () => {
    const outerRead = new DataObject(new TaggedObject(outer, scopeOf(decodeBlob(inner.bytes), left)), pointer);
    const innerRead = await outerRead.data.to.read();
    assert.instanceOf(innerRead, TaggedObject);
    const { a, b } = new DataObject(innerRead, pair).data;
    expect(await a.read()).toBe(left);
    await expect(b.read()).rejects.toThrow(AbsentBlob);
  });

  it.each([
    [
      "first",
      [
        Reference.fromBlob(inner),
        new Reference(inner.link, scopeOf(decodeBlob(inner.bytes), left, right, pair, schemaRoot)),
      ],
    ],
    [
      "last",
      [
        new Reference(inner.link, scopeOf(decodeBlob(inner.bytes), left, right, pair, schemaRoot)),
        Reference.fromBlob(inner),
      ],
    ],
  ])(
    "is the object and what it links to, where a set holds as one member two references of one link, and the one given %s has the object at hand and the other reads it of a scope",
    async (_, references) => {
      const [member, ...rest] = setOf(references);
      assert.exists(member);
      expect(rest).toEqual([]);
      const { a, b } = new DataObject(await readObject(member), pair).data;
      expect(await a.read()).toBe(left);
      expect(await b.read()).toBe(right);
    },
  );

  it("is absent where its scope gives no blob, by an error that has the link", async () => {
    const reading = new Reference(left.link, scopeOf()).read();
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: left.link });
  });
});

describe("the links read of the data of an object", () => {
  const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
  const photo = decodeBlob(Uint8Array.of(0x89, 0x50, 0x4e, 0x47));
  const inner = encodeObject(pointer, { to: Reference.fromBlob(photo) });
  const outer = encodeObject(pointer, { to: Reference.fromBlob(inner) });

  it("read what the object reads, so data written again holds what it held", async () => {
    const written = encodeObject(pointer, { to: outer.data.to });
    expect(written.link).toBe(outer.link);
    expect(new Set((await Closure.readFrom(written)).blobs.keys())).toEqual(
      new Set([outer, inner, photo, pointer, schemaRoot].map(({ link }) => link)),
    );
  });

  it("read the blobs that the references of the object were made of", async () => {
    const innerRead = await outer.data.to.read();
    expect(innerRead.link).toBe(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
  });

  it("read what the object was read of, where the object is read of a scope", async () => {
    const outerRead = new DataObject(
      new TaggedObject(new DecodedObject(outer.bytes), scopeOf(decodeBlob(inner.bytes), photo, pointer, schemaRoot)),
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
  const tagged = (hex: string) => decodeBlob(hexToBytes(`da656f663f${hex}`));

  it("starts the blob of an object", () => {
    expect(hasObjectTag(encodeObject(login, greeting))).toBe(true);
  });

  it.each([
    ["holds no type", tagged("80")],
    ["is cut short", tagged("82")],
    ["is followed by another item", decodeBlob(Uint8Array.of(...encodeObject(login, greeting).bytes, 0))],
  ])("starts a blob that is malformed, as what is under it %s", (_, blob) => {
    expect(hasObjectTag(blob)).toBe(true);
    expect(checkObject(blob)).toBeInstanceOf(MalformedObject);
  });

  it.each([
    ...malformed,
    ["that is the number of the tag under no tag", decodeBlob(hexToBytes("1a656f663f"))] as const,
  ])("does not start a blob %s", (_, blob) => {
    expect(hasObjectTag(blob)).toBe(false);
  });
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
    const object = readingNothing(encodeUncheckedObject(login, { v: 1 }));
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
    const object = readingNothing(encodeUncheckedObject(login, { v: 1 }));
    expect(objectFitting(object, login)).toBeUndefined();
  });
});

test("an object read with a schema decoded from the same bytes keeps its link", () => {
  const object = encodeObject(login, greeting);
  const schema = new SchemaObject(new DecodedObject(login.bytes));
  expect(new DataObject(object, schema).link).toBe(object.link);
});
