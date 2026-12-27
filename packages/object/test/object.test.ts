import { createHash } from "node:crypto";
import { hexToBytes } from "@noble/hashes/utils.js";
import { assert, describe, expect, expectTypeOf, it, test } from "vitest";
import {
  AbsentBlob,
  type Blob,
  type BlobAt,
  Closure,
  checkObject,
  DataObject,
  type DataOf,
  type DataWithTargetsOf,
  DecodedObject,
  decodeBlob,
  ExtendedScope,
  emptyScope,
  encodeObject,
  encodeSchema,
  hasObjectTag,
  type LinkItem,
  LinkValue,
  MalformedObject,
  ObjectValue,
  objectFitting,
  objectFormat,
  objectNaming,
  readBlob,
  readObject,
  SchemaObject,
  schemaRoot,
  scopeHolding,
  setOf,
  TaggedObject,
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
const scopeOf = (...blobs: Blob[]) => new ExtendedScope(emptyScope, blobs);
const encodeUncheckedObject = (schema: SchemaObject, data: ValueMap) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(schema.link, data)));
const readingNothing = (blob: DecodedObject) => new TaggedObject(blob, scopeOf());
const malformed: [string, Blob][] = [
  ["of no bytes", decodeBlob(new Uint8Array())],
  ["that is a map under no tag", decodeBlob(hexToBytes("a0"))],
  ["that is a link alone", decodeBlob(hexToBytes(`da656f66215820${texts.link.slice("sha256:".length)}`))],
  ["written in JSON", decodeBlob(new TextEncoder().encode(`{"$schema":{"$link":"${texts.link}"},"v":1}`))],
];

describe("an object", () => {
  it.each<[string, SchemaObject, DataWithTargetsOf<SchemaObject>, DataOf<SchemaObject>]>([
    ["fields", login, greeting, greeting],
    [
      "fields of every kind",
      everyKind,
      {
        array: ["two", "one"],
        set: setOf([1, 2]),
        link: login,
        bytes: Uint8Array.of(1),
        integer: 3,
        string: "hello",
        boolean: true,
      },
      {
        array: ["two", "one"],
        set: setOf([1, 2]),
        link: new LinkValue(login.link),
        bytes: Uint8Array.of(1),
        integer: 3,
        string: "hello",
        boolean: true,
      },
    ],
    ["no fields", texts, {}, {}],
    [
      "a field of any name, as it keeps none for its schema",
      namedSchema,
      { $schema: "note", schema: login },
      { $schema: "note", schema: new LinkValue(login.link) },
    ],
  ])(
    "holding %s reads back with the same link, each link field as the link of the blob it was written of",
    (_, schema, data, dataRead) => {
      const object = encodeObject(schema, data);
      const read = new DataObject(object, schema);
      expect(read.data).toEqual(dataRead);
      expect(read.link).toBe(object.link);
      expect(read.schema).toBe(schema);
    },
  );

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
    encodeObject(receipt, { login });
    // @ts-expect-error: the link of `login` is typed to a schema.
    encodeObject(receipt, { login: anything });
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
      to: new TaggedObject(blob, scopeOf(login, schemaRoot)),
    });
    expect(blob.type).toBe(login.link);
    expect(new DataObject(readingNothing(blob), login).data).toEqual(data);
    expect(new DataObject(await pointing.readLinkedObject(pointing.data.to.link), login).data).toEqual(data);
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
    const object = encodeObject(namedSchema, { $schema: "named", schema: login });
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

describe("an object written of a blob", () => {
  const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
  const object = encodeObject(login, greeting);

  it("holds the link of the blob", () => {
    expect(encodeObject(pointer, { to: object }).data.to).toEqual(new LinkValue(object.link));
  });

  it("takes, to the compiler, a blob at a link to what the field is told to lead to, and reads back a link to the same", () => {
    const typedPointer: SchemaObject<{
      readonly title: "Pointer";
      readonly fields: { readonly to: LinkItem<typeof object> };
    }> = new SchemaObject(pointer);
    expectTypeOf<DataWithTargetsOf<typeof typedPointer>["to"]>().toEqualTypeOf<BlobAt<typeof object>>();
    expectTypeOf<DataOf<typeof typedPointer>["to"]>().toEqualTypeOf<LinkValue<typeof object>>();
    expectTypeOf(object).toExtend<BlobAt<typeof object>>();
    expectTypeOf(decodeBlob(Uint8Array.of(1))).not.toExtend<BlobAt<typeof object>>();
  });

  it("is refused of bytes that are an object and read nothing of what it links to", () => {
    expect(() => encodeObject(pointer, { to: decodeBlob(object.bytes) })).toThrow(
      `${object.link} is an object, and is given as bytes`,
    );
  });

  it("is refused a link that was read, which comes with no blob, and the compiler takes none", () => {
    const { to } = encodeObject(pointer, { to: object }).data;
    // @ts-expect-error a link field is written of a blob.
    expect(() => encodeObject(pointer, { to })).toThrow(`a link to ${object.link} is given with no blob`);
  });

  it.each(malformed)("is written of a blob %s", (_, blob) => {
    expect(encodeObject(pointer, { to: blob }).data.to.link).toBe(blob.link);
  });
});

describe("a link value", () => {
  it("requires more than its public members to satisfy the compiler", () => {
    expectTypeOf<Pick<LinkValue, keyof LinkValue>>().not.toExtend<LinkValue>();
  });

  it("is not, to the compiler, what a blob of the same link is", () => {
    expectTypeOf<Blob>().not.toExtend<LinkValue>();
    expectTypeOf<LinkValue>().not.toExtend<Blob>();
  });
});

describe("what an object links to", () => {
  const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
  const pair = encodeSchema({ title: "Pair", fields: { a: { type: "link" }, b: { type: "link" } } });
  const photo = decodeBlob(Uint8Array.of(0x89, 0x50, 0x4e, 0x47));
  const inner = encodeObject(pointer, { to: photo });
  const outer = encodeObject(pointer, { to: inner });
  const scopeOfBlobsReadAgain = (...blobs: Blob[]) => scopeOf(...blobs.map((blob) => decodeBlob(blob.bytes)));

  it("is read of an object written of blobs, and of each object among them in turn, with nothing else given", async () => {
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
    await expect(outerRead.readLinkedBlob(outerRead.data.to.link)).rejects.toThrow(AbsentBlob);
  });

  it("is read by an object made of another as that one reads it", async () => {
    const innerRead = await new DataObject(outer, pointer).readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
  });

  it("is read of each blob that the object was written of, where one has what it links to at hand and another reads it of a scope", async () => {
    const text = decodeBlob(new TextEncoder().encode("a caption"));
    const captioned = encodeObject(pair, {
      a: await readBlob(inner.link, scopeOfBlobsReadAgain(inner, photo, pointer, schemaRoot)),
      b: text,
    });
    const innerRead = await captioned.readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect((await innerRead.readLinkedBlob(photo.link)).bytes).toEqual(photo.bytes);
    expect(await captioned.readLinkedBlob(text.link)).toBe(text);
  });

  it.each([
    ["first", (atHand: Blob, ofScope: Blob) => ({ a: atHand, b: ofScope })],
    ["last", (atHand: Blob, ofScope: Blob) => ({ a: ofScope, b: atHand })],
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
    const innerRead = await encodeObject(pointer, { to: readingNothing(inner) }).readLinkedBlob(inner.link);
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

  it("is read of the scope of an object, whatever the objects that the scope gives read themselves", async () => {
    const outerRead = new TaggedObject(outer, scopeOf(readingNothing(inner), photo, pointer, schemaRoot));
    const innerRead = await outerRead.readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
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
    const innerRead = await outer.readLinkedObject(outer.data.to.link);
    expect(innerRead.type).toBe(pointer.link);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
    const outerOfScope = new DataObject(
      new TaggedObject(outer, scopeOfBlobsReadAgain(outer, inner, photo, pointer, schemaRoot)),
      pointer,
    );
    const innerOfScope = await outerOfScope.readLinkedObject(outerOfScope.data.to.link);
    expect((await innerOfScope.readLinkedBlob(photo.link)).bytes).toEqual(photo.bytes);
  });

  it("is refused through the data where the blob is no object", async () => {
    await expect(inner.readLinkedObject(inner.data.to.link)).rejects.toThrow(
      `${photo.link} is not an object: the bytes are not a CBOR sequence`,
    );
  });
});

describe("what is read at a link of a scope", () => {
  const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
  const pair = encodeSchema({ title: "Pair", fields: { a: { type: "link" }, b: { type: "link" } } });
  const [left, right] = [decodeBlob(Uint8Array.of(1)), decodeBlob(Uint8Array.of(2))];
  const inner = encodeObject(pair, { a: left, b: right });
  const outer = encodeObject(pointer, { to: inner });

  it("is the blob that the scope holds", async () => {
    expect(await readBlob(left.link, scopeOf(left))).toBe(left);
  });

  it("is, of the scope holding an object, that object as one that reads what it links to", async () => {
    const innerRead = await readBlob(inner.link, scopeHolding(inner));
    assert.instanceOf(innerRead, TaggedObject);
    expect(innerRead.link).toBe(inner.link);
    expect(await innerRead.readLinkedBlob(left.link)).toBe(left);
  });

  it("is an object that reads what it links to of that scope in turn", async () => {
    const scope = scopeOf(decodeBlob(inner.bytes), left, right, pair, schemaRoot);
    const innerRead = await readObject(inner.link, scope);
    expect(await innerRead.readLinkedBlob(left.link)).toBe(left);
  });

  it("is, to the compiler, a blob at a link to what the link asked is to", async () => {
    expectTypeOf(await readBlob(inner.link, scopeHolding(inner))).toEqualTypeOf<BlobAt<typeof inner>>();
  });

  it("is what the object reads, where the link is read of the data of an object that the scope gave", async () => {
    const outerRead = new DataObject(new TaggedObject(outer, scopeOf(inner, left)), pointer);
    const innerRead = new DataObject(await outerRead.readLinkedObject(outerRead.data.to.link), pair);
    const { a, b } = innerRead.data;
    expect(await innerRead.readLinkedBlob(a.link)).toBe(left);
    await expect(innerRead.readLinkedBlob(b.link)).rejects.toThrow(AbsentBlob);
  });

  it("is refused as an object where the blob is none", async () => {
    await expect(readObject(left.link, scopeOf(left))).rejects.toThrow(
      `${left.link} is not an object: the CBOR item is not an object`,
    );
  });

  it("is absent where the scope gives no blob, by an error that has the link", async () => {
    const reading = readBlob(left.link, scopeOf());
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: left.link });
    await expect(readObject(inner.link, scopeOf())).rejects.toThrow(AbsentBlob);
  });
});

describe("a set of blobs", () => {
  const pair = encodeSchema({ title: "Pair", fields: { a: { type: "link" }, b: { type: "link" } } });
  const [left, right] = [decodeBlob(Uint8Array.of(1)), decodeBlob(Uint8Array.of(2))];
  const inner = encodeObject(pair, { a: left, b: right });

  it.each([
    ["first", (atHand: Blob, ofScope: Blob) => [atHand, ofScope]],
    ["last", (atHand: Blob, ofScope: Blob) => [ofScope, atHand]],
  ])(
    "holds as one member two blobs of one link, where the one given %s has what it links to at hand and the other reads it of a scope, and that member reads what it links to",
    async (_, blobsOf) => {
      const ofScope = await readBlob(inner.link, scopeOf(decodeBlob(inner.bytes), left, right, pair, schemaRoot));
      const [member, ...rest] = setOf(blobsOf(inner, ofScope));
      assert.instanceOf(member, TaggedObject);
      expect(rest).toEqual([]);
      const { a, b } = new DataObject(member, pair).data;
      expect(await member.readLinkedBlob(a.link)).toBe(left);
      expect(await member.readLinkedBlob(b.link)).toBe(right);
    },
  );
});

describe("the links read of the data of an object", () => {
  const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
  const photo = decodeBlob(Uint8Array.of(0x89, 0x50, 0x4e, 0x47));
  const inner = encodeObject(pointer, { to: photo });
  const outer = encodeObject(pointer, { to: inner });

  it("read the blobs that the object was written of", async () => {
    const innerRead = await outer.readLinkedBlob(outer.data.to.link);
    expect(innerRead.link).toBe(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
  });

  it("read what the object reads, so an object written again of the blobs read holds what it held", async () => {
    const written = encodeObject(pointer, { to: await outer.readLinkedBlob(outer.data.to.link) });
    expect(written.link).toBe(outer.link);
    expect(new Set((await Closure.readFrom(written)).blobs.keys())).toEqual(
      new Set([outer, inner, photo, pointer, schemaRoot].map(({ link }) => link)),
    );
  });

  it("read what the object was read of, where the object is read of a scope", async () => {
    const outerRead = new DataObject(
      new TaggedObject(new DecodedObject(outer.bytes), scopeOf(inner, photo, pointer, schemaRoot)),
      pointer,
    );
    const written = encodeObject(pointer, { to: await outerRead.readLinkedBlob(outerRead.data.to.link) });
    const innerRead = await written.readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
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
