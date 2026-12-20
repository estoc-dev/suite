import { createHash } from "node:crypto";
import { hexToBytes } from "@noble/hashes/utils.js";
import { assert, describe, expect, expectTypeOf, it, test } from "vitest";
import {
  AbsentBlob,
  Blob,
  blobsOf,
  CborSequence,
  Closure,
  checkObject,
  DataObject,
  encodeObject,
  encodeSchema,
  hasObjectTag,
  type Link,
  type LinkItem,
  LinkValue,
  MalformedObject,
  ObjectValue,
  objectFitting,
  objectFormat,
  type Reader,
  readObject,
  readObjectFitting,
  readObjectNaming,
  SchemaObject,
  schemaRoot,
  TaggedObject,
  taggedObjectOf,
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
        link: new LinkValue(login.link),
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
      { $schema: "note", schema: new LinkValue(login.link) },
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
    const linkToAnything: Link<unknown> = login.link;
    encodeObject(receipt, { login: new LinkValue(login.link) });
    // @ts-expect-error: the link of `login` is typed to a schema.
    encodeObject(receipt, { login: new LinkValue(linkToAnything) });
  });

  it("is refused when read with a schema other than its own, even one its data fits", () => {
    expect(() => new DataObject(encodeObject(login, greeting), texts)).toThrow();
  });

  it.each(malformed)("is refused %s", (_, blob) => {
    expect(() => new DataObject(new TaggedObject(blob), texts)).toThrow();
  });
});

test("the blobs of an object are the object and the blobs of its schema", () => {
  const object = encodeObject(login, greeting);
  expect(blobsOf(object)).toEqual([object, ...login.blobs]);
});

test("the blobs of an object with those of its parts hold each blob once by its link, those of the object first", () => {
  const object = encodeObject(login, greeting);
  const part = encodeObject(login, { ...greeting, nonce: "9a2e" });
  const blobs = blobsOf(object, [part, ...login.blobs, encodeObject(login, greeting)]);
  expect(blobs.map((blob) => blob.link)).toEqual([object, ...login.blobs, part].map((blob) => blob.link));
});

describe("an object read by its link", () => {
  const object = encodeObject(login, greeting);

  it("is the object whose blob the reader gives for the link", async () => {
    expect(await readObject(new Map([[object.link, object]]), object.link, login)).toEqual(object);
  });

  it("is refused when the reader gives no blob for the link, by an error that has the link", async () => {
    const reading = readObject(new Map(), object.link, login);
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: object.link });
  });

  it("is refused when the reader gives another blob for the link", async () => {
    const other = encodeObject(login, { ...greeting, nonce: "9a2e" });
    await expect(readObject(new Map([[object.link, other]]), object.link, login)).rejects.toThrow(/is another blob/);
  });
});

describe("what a blob decodes to", () => {
  it("is the same however the blob is read", async () => {
    const data = { ...greeting, nonce: "read three ways" };
    const blob = new Blob(objectFormat.encode(new ObjectValue(login.link, data)));
    const { link } = blob;
    expect(taggedObjectOf(blob)?.descriptor).toBe(login.link);
    expect(new DataObject(new TaggedObject(blob), login).data).toEqual(data);
    expect((await readObject(new Map([[link, blob]]), link, login)).data).toEqual(data);
  });

  test("a blob whose data does not fit its schema is refused each time it is read", () => {
    const blob = new Blob(objectFormat.encode(new ObjectValue(login.link, { audience: 1 })));
    expect(() => new DataObject(new TaggedObject(blob), login)).toThrow(/does not fit its schema/);
    expect(() => new DataObject(new TaggedObject(blob), login)).toThrow(/does not fit its schema/);
  });
});

describe("a tagged object", () => {
  it("is read without the schema its descriptor names, whether or not the data fits it", () => {
    expect(new TaggedObject(encodeObject(login, greeting)).descriptor).toBe(login.link);
    const unfit = new TaggedObject(new Blob(objectFormat.encode(new ObjectValue(login.link, { v: 1 }))));
    expect(unfit.descriptor).toBe(login.link);
  });

  it("has its data read as fields by the schema its descriptor names alone", () => {
    const object = new TaggedObject(encodeObject(login, greeting));
    expect(() => new DataObject(object, texts)).toThrow(`the object is written to ${login.link}, not to ${texts.link}`);
  });

  it.each(malformed)("is not read from a blob %s", (_, blob) => {
    expect(() => new TaggedObject(blob)).toThrow();
    expect(taggedObjectOf(blob)).toBeUndefined();
  });

  it.each(malformed)("is given as malformed, with its blob and why, when checked of a blob %s", (_, blob) => {
    const malformedObject = checkObject(blob);
    assert.instanceOf(malformedObject, MalformedObject);
    expect(malformedObject.blob).toBe(blob);
    expect(() => new TaggedObject(blob)).toThrow(malformedObject.reason);
  });

  it("is given as it is when checked of the blob of one", () => {
    const object = encodeObject(login, greeting);
    expect(checkObject(new Blob(object.bytes))).toEqual(new TaggedObject(object));
  });

  it("is read from data that is not a map, and links to what that data links to, though no schema reads it", () => {
    const blob = new Blob(hexToBytes(`da656f663f82da656f66215820${login.link.slice("sha256:".length)}f93c00`));
    const object = new TaggedObject(blob);
    expect(object.links).toEqual([login.link]);
    expect(() => new DataObject(object, login)).toThrow(/map of its fields/);
    expect(objectFitting(blob, login)).toBeUndefined();
  });

  it("links to its descriptor and then to each link in its data", () => {
    const object = encodeObject(namedSchema, { $schema: "named", schema: new LinkValue(login.link) });
    expect(new TaggedObject(object).links).toEqual([namedSchema.link, login.link]);
  });
});

describe("a link made of a blob", () => {
  const object = encodeObject(login, greeting);

  it("is the link of the blob", () => {
    expect(new LinkValue(object)).toEqual(new LinkValue(object.link));
  });

  it("is, to the compiler, a link to what the link of the blob is to", () => {
    expectTypeOf(new LinkValue(object)).toEqualTypeOf<LinkValue<typeof object>>();
    expectTypeOf(new LinkValue(new Blob(object.bytes))).toEqualTypeOf<LinkValue<unknown>>();
  });
});

describe("a link value", () => {
  it("requires more than its public members to satisfy the compiler", () => {
    expectTypeOf<Pick<LinkValue<unknown>, keyof LinkValue<unknown>>>().not.toExtend<LinkValue<unknown>>();
  });
});

describe("what an object links to", () => {
  const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
  const pair = encodeSchema({ title: "Pair", fields: { a: { type: "link" }, b: { type: "link" } } });
  const photo = new Blob(Uint8Array.of(0x89, 0x50, 0x4e, 0x47));
  const inner = encodeObject(pointer, { to: new LinkValue(photo) });
  const outer = encodeObject(pointer, { to: new LinkValue(inner) });
  const readerOf = (...blobs: Blob[]) => new Map(blobs.map((blob) => [blob.link, blob] as const));
  const plainBlobsOf = (...blobs: Blob[]) => readerOf(...blobs.map((blob) => new Blob(blob.bytes)));
  const readings: readonly [
    string,
    (source: Reader | TaggedObject, link: Link<unknown>, schema: typeof pointer) => Promise<TaggedObject | undefined>,
  ][] = [
    ["by its link", readObject],
    ["that names a schema", readObjectNaming],
    ["that fits a schema", readObjectFitting],
  ];

  it("is read of an object encoded with links made of blobs, and of each object among them in turn, with nothing else given", async () => {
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
    const schemaOfBytes = new SchemaObject(new TaggedObject(new Blob(pointer.bytes)));
    expect(await schemaOfBytes.readLinkedBlob(schemaRoot.link)).toBe(schemaRoot);
  });

  it("is read by an object made of another as that one reads it", async () => {
    const innerRead = await new DataObject(new TaggedObject(outer), pointer).readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
  });

  it.each([
    ["first", { a: new LinkValue(inner), b: new LinkValue(new Blob(inner.bytes)) }],
    ["last", { b: new LinkValue(new Blob(inner.bytes)), a: new LinkValue(inner) }],
  ])(
    "is read through a blob that two fields link to, where the field written %s holds what the blob links to",
    async (_, data) => {
      const innerRead = await encodeObject(pair, data).readLinkedBlob(inner.link);
      assert.instanceOf(innerRead, TaggedObject);
      expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
    },
  );

  it("is read through the schema of an object that also links to its schema by a blob that holds nothing", async () => {
    const selfDescribed = encodeObject(pointer, { to: new LinkValue(new Blob(pointer.bytes)) });
    const schemaRead = await selfDescribed.readLinkedBlob(pointer.link);
    assert.instanceOf(schemaRead, TaggedObject);
    expect(await schemaRead.readLinkedBlob(schemaRoot.link)).toBe(schemaRoot);
  });

  it("is read through two objects of one link that each hold one of the two blobs they link to", async () => {
    const [left, right] = [new Blob(Uint8Array.of(1)), new Blob(Uint8Array.of(2))];
    const holdingLeft = encodeObject(pair, { a: new LinkValue(left), b: new LinkValue(right.link) });
    const holdingRight = encodeObject(pair, { a: new LinkValue(left.link), b: new LinkValue(right) });
    const both = encodeObject(pair, { a: new LinkValue(holdingLeft), b: new LinkValue(holdingRight) });
    const read = await both.readLinkedBlob(holdingLeft.link);
    assert.instanceOf(read, TaggedObject);
    expect(await read.readLinkedBlob(left.link)).toBe(left);
    expect(await read.readLinkedBlob(right.link)).toBe(right);
  });

  it("is refused for a link that the object does not link to", async () => {
    await expect(outer.readLinkedBlob(photo.link)).rejects.toThrow(`${outer.link} does not link to ${photo.link}`);
  });

  it("is absent of an object encoded with a link made of a link, by an error that has the link", async () => {
    const reading = encodeObject(pointer, { to: new LinkValue(photo.link) }).readLinkedBlob(photo.link);
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: photo.link });
  });

  it("is absent of an object made of a blob alone", async () => {
    await expect(new TaggedObject(new Blob(outer.bytes)).readLinkedBlob(inner.link)).rejects.toThrow(AbsentBlob);
  });

  it("is absent past a blob that was not given as an object, where nothing else held gives it", async () => {
    const innerRead = await encodeObject(pointer, { to: new LinkValue(new Blob(inner.bytes)) }).readLinkedBlob(
      inner.link,
    );
    assert.instanceOf(innerRead, TaggedObject);
    await expect(innerRead.readLinkedBlob(photo.link)).rejects.toThrow(AbsentBlob);
  });

  it.each(readings)(
    "is read of the reader of an object read %s, and of that reader by each object among them in turn",
    async (_, read) => {
      const outerRead = await read(plainBlobsOf(outer, inner, photo, ...pointer.blobs), outer.link, pointer);
      assert.exists(outerRead);
      const innerRead = await outerRead.readLinkedBlob(inner.link);
      assert.instanceOf(innerRead, TaggedObject);
      expect((await innerRead.readLinkedBlob(photo.link)).bytes).toEqual(photo.bytes);
      const schemaRead = await innerRead.readLinkedBlob(pointer.link);
      assert.instanceOf(schemaRead, TaggedObject);
      expect((await schemaRead.readLinkedBlob(schemaRoot.link)).link).toBe(schemaRoot.link);
    },
  );

  it("is read of the reader of an object, whatever the blobs that the reader gives were made of", async () => {
    const innerByLink = encodeObject(pointer, { to: new LinkValue(photo.link) });
    const outerRead = await readObject(readerOf(outer, innerByLink, photo), outer.link, pointer);
    const innerRead = await outerRead.readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
  });

  it("is read of a reader that holds a part of the closure, and absent at the link the reader gives no blob for", async () => {
    const outerRead = await readObject(plainBlobsOf(outer, inner), outer.link, pointer);
    expect(outerRead.data.to.link).toBe(inner.link);
    const innerRead = await outerRead.readLinkedBlob(inner.link);
    assert.instanceOf(innerRead, TaggedObject);
    const reading = innerRead.readLinkedBlob(photo.link);
    await expect(reading).rejects.toBeInstanceOf(AbsentBlob);
    await expect(reading).rejects.toMatchObject({ link: photo.link });
  });

  it.each(readings)(
    "is read %s of the object that links to it, and reads what it links to as that object does",
    async (_, read) => {
      const innerRead = await read(outer, inner.link, pointer);
      assert.exists(innerRead);
      expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
      const outerOfReader = await readObject(plainBlobsOf(outer, inner, photo, ...pointer.blobs), outer.link);
      const innerOfReader = await read(outerOfReader, inner.link, pointer);
      assert.exists(innerOfReader);
      expect((await innerOfReader.readLinkedBlob(photo.link)).bytes).toEqual(photo.bytes);
    },
  );

  it("is read by its link with no schema, as the object that the blob holds", async () => {
    const innerRead = await readObject(outer, inner.link);
    expect(innerRead.descriptor).toBe(pointer.link);
    expect(await innerRead.readLinkedBlob(photo.link)).toBe(photo);
  });

  it.each(readings)("is refused %s of an object that does not link to it", async (_, read) => {
    await expect(read(outer, photo.link, pointer)).rejects.toThrow(`${outer.link} does not link to ${photo.link}`);
  });

  it("is refused by its link where the blob is no object, and is none that names or fits a schema", async () => {
    await expect(readObject(inner, photo.link)).rejects.toThrow("the bytes are not a CBOR sequence");
    expect(await readObjectNaming(inner, photo.link, pointer)).toBeUndefined();
    expect(await readObjectFitting(inner, photo.link, pointer)).toBeUndefined();
  });
});

describe("the tag of an object", () => {
  const tagged = (hex: string) => new Blob(hexToBytes(`da656f663f${hex}`));

  it("starts the blob of an object", () => {
    expect(hasObjectTag(encodeObject(login, greeting))).toBe(true);
  });

  it.each([
    ["holds no descriptor", tagged("80")],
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

describe("a tagged object read from an item of a CBOR sequence", () => {
  const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
  const photo = new Blob(Uint8Array.of(0x89, 0x50, 0x4e, 0x47));
  const writtenPointer = encodeObject(pointer, { to: new LinkValue(photo.link) });

  it("links to what its data links to, reads as fields by its schema, and has a closure that holds them", async () => {
    const object = new TaggedObject(new CborSequence(writtenPointer.bytes).onlyItem);
    expect(object.links).toEqual([pointer.link, photo.link]);
    expect(new DataObject(object, pointer).data).toEqual({ to: new LinkValue(photo.link) });
    const reader = new Map<Link<unknown>, Blob>([object, photo, ...pointer.blobs].map((blob) => [blob.link, blob]));
    expect([...(await Closure.readFrom(reader, object.link)).blobs.keys()]).toContain(photo.link);
  });
});

describe("the object read that names a schema", () => {
  it("is the object where the blob names the schema, and none where it names another", async () => {
    const object = encodeObject(login, greeting);
    const reader = { get: async () => object };
    expect(await readObjectNaming(reader, object.link, login)).toEqual(object);
    expect(await readObjectNaming(reader, object.link, texts)).toBeUndefined();
  });

  it.each(malformed)("is none of a blob %s", async (_, blob) => {
    expect(await readObjectNaming({ get: async () => blob }, blob.link, login)).toBeUndefined();
  });

  it("is refused where the blob names the schema and its data does not fit it", async () => {
    const blob = new Blob(objectFormat.encode(new ObjectValue(login.link, { v: 1 })));
    await expect(readObjectNaming({ get: async () => blob }, blob.link, login)).rejects.toThrow(
      "does not fit its schema",
    );
  });

  it("is refused where the reader gives no blob", async () => {
    const { link } = encodeObject(login, greeting);
    await expect(readObjectNaming({ get: async () => undefined }, link, login)).rejects.toThrow(AbsentBlob);
  });
});

describe("the object read that fits a schema", () => {
  it("is the object where the blob names the schema and fits it, and none where it names another", async () => {
    const object = encodeObject(login, greeting);
    const reader = { get: async () => object };
    expect(await readObjectFitting(reader, object.link, login)).toEqual(object);
    expect(await readObjectFitting(reader, object.link, texts)).toBeUndefined();
  });

  it.each(malformed)("is none of a blob %s", async (_, blob) => {
    expect(await readObjectFitting({ get: async () => blob }, blob.link, login)).toBeUndefined();
  });

  it("is none where the blob names the schema and its data does not fit it", async () => {
    const blob = new Blob(objectFormat.encode(new ObjectValue(login.link, { v: 1 })));
    expect(await readObjectFitting({ get: async () => blob }, blob.link, login)).toBeUndefined();
  });

  it("is refused where the reader gives no blob", async () => {
    const { link } = encodeObject(login, greeting);
    await expect(readObjectFitting({ get: async () => undefined }, link, login)).rejects.toThrow(AbsentBlob);
  });
});

test("an object read with a schema decoded from the same bytes keeps its link", () => {
  const object = encodeObject(login, greeting);
  const schema = new SchemaObject(new TaggedObject(new Blob(login.bytes)));
  expect(new DataObject(object, schema).link).toBe(object.link);
});
