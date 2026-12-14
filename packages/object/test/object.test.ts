import { createHash } from "node:crypto";
import { hexToBytes } from "@noble/hashes/utils.js";
import { decode, Tag } from "cbor2";
import { afterEach, assert, describe, expect, it, test, vi } from "vitest";
import {
  AbsentBlob,
  Bytes,
  blobsOf,
  Closure,
  cborSequenceIn,
  encodeObject,
  encodeSchema,
  type Link,
  LinkValue,
  ObjectValue,
  objectFitting,
  objectFormat,
  readObject,
  readObjectFitting,
  readObjectNaming,
  SchemaObject,
  TypedObject,
  UntypedObject,
  untypedObjectIn,
  untypedObjectOf,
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
const malformed: [string, Bytes<never>][] = [
  ["of no bytes", new Bytes(new Uint8Array())],
  ["that is a map under no tag", new Bytes(hexToBytes("a0"))],
  ["that is a link alone", new Bytes(hexToBytes(`da656f66215820${texts.link.slice("sha256:".length)}`))],
  ["written in JSON", new Bytes(new TextEncoder().encode(`{"$schema":{"$link":"${texts.link}"},"v":1}`))],
];

describe("an object", () => {
  it.each<[string, SchemaObject, ValueMap]>([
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
    const read = new TypedObject(object, schema);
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
    const typedLogin = encodeSchema<typeof greeting>(loginDocument);
    const dataWithoutNonce = { audience: "https://app.estoc.dev" };
    // @ts-expect-error: the schema holds `nonce`, which this data leaves out.
    expect(() => encodeObject(typedLogin, dataWithoutNonce)).toThrow("#/nonce: left out");
  });

  it("takes no link to anything for a field whose link is to one kind, which the compiler checks", () => {
    const receipt = encodeSchema<{ readonly login: LinkValue<SchemaObject> }>({
      title: "Receipt",
      fields: { login: { type: "link" } },
    });
    const linkToAnything: Link<unknown> = login.link;
    encodeObject(receipt, { login: new LinkValue(login.link) });
    // @ts-expect-error: the link of `login` is typed to a schema.
    encodeObject(receipt, { login: new LinkValue(linkToAnything) });
  });

  it("is refused when read with a schema other than its own, even one its data fits", () => {
    expect(() => new TypedObject(encodeObject(login, greeting), texts)).toThrow();
  });

  it.each(malformed)("is refused %s", (_, blob) => {
    expect(() => new TypedObject(blob, texts)).toThrow();
  });
});

test("the blobs of an object are the object and the blobs of its schema", () => {
  const object = encodeObject(login, greeting);
  expect(blobsOf(object)).toEqual([object, ...login.blobs]);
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
  // why: encoded by the format alone, not by `encodeObject`, so that no decoded object is kept under their link before the test reads them.
  const written = (nonce: string) =>
    new Bytes(objectFormat.encode(new ObjectValue(login.link, { ...greeting, nonce })));

  afterEach(() => vi.restoreAllMocks());

  it("is kept under its link, so that while it is kept the blob is decoded once however it is read, and validated once for both a typed object and readObject", async () => {
    const blob = written("read four ways");
    const { link } = blob;
    const decode = vi.spyOn(objectFormat, "decode");
    const validate = vi.spyOn(login, "validate");
    expect(untypedObjectOf(blob)?.descriptor).toBe(login.link);
    expect(login.dataOf(new UntypedObject(blob))).toEqual({ ...greeting, nonce: "read four ways" });
    expect(new TypedObject(blob, login).link).toBe(link);
    expect((await readObject(new Map([[link, blob]]), link, login)).link).toBe(link);
    expect(decode).toHaveBeenCalledTimes(1);
    expect(validate).toHaveBeenCalledTimes(1);
  });

  test("a blob whose data does not fit its schema is refused each time it is read", () => {
    const blob = new Bytes(objectFormat.encode(new ObjectValue(login.link, { audience: 1 })));
    expect(() => new TypedObject(blob, login)).toThrow(/does not fit its schema/);
    expect(() => new TypedObject(blob, login)).toThrow(/does not fit its schema/);
  });

  describe("of a blob with many bytes in it", () => {
    const attachment = encodeSchema({
      title: "Attachment",
      fields: { name: { type: "string" }, bytes: { type: "bytes" } },
    });
    const MiB = 1024 * 1024;
    const writtenWith = (name: string, length: number) =>
      new Bytes(objectFormat.encode(new ObjectValue(attachment.link, { name, bytes: new Uint8Array(length) })));

    it("is kept until the blobs read after it are longer together than what is kept", () => {
      const [first, second, third] = [
        writtenWith("first", 12 * MiB),
        writtenWith("second", 12 * MiB),
        writtenWith("third", 12 * MiB),
      ];
      for (const blob of [first, second, third]) new TypedObject(blob, attachment);
      const decode = vi.spyOn(objectFormat, "decode");
      expect(new TypedObject(third, attachment).data.name).toBe("third");
      expect(decode).not.toHaveBeenCalled();
      expect(new TypedObject(first, attachment).data.name).toBe("first");
      expect(decode).toHaveBeenCalledTimes(1);
    });

    it("is not kept where the blob alone is longer than that, and is read as any other", () => {
      const blob = writtenWith("alone", 33 * MiB);
      const decode = vi.spyOn(objectFormat, "decode");
      expect(new TypedObject(blob, attachment).data.name).toBe("alone");
      expect(new TypedObject(blob, attachment).data.name).toBe("alone");
      expect(decode).toHaveBeenCalledTimes(2);
    });
  });
});

describe("an untyped object", () => {
  it("is read without the schema its descriptor names, whether or not the data fits it", () => {
    expect(new UntypedObject(encodeObject(login, greeting)).descriptor).toBe(login.link);
    const unfit = new UntypedObject(new Bytes(objectFormat.encode(new ObjectValue(login.link, { v: 1 }))));
    expect(unfit.descriptor).toBe(login.link);
    expect(login.dataOf(unfit)).toEqual({ v: 1 });
  });

  it("has its data read as fields by the schema its descriptor names alone", () => {
    const object = new UntypedObject(encodeObject(login, greeting));
    expect(() => texts.dataOf(object)).toThrow(`the object is written to ${login.link}, not to ${texts.link}`);
  });

  it.each(malformed)("is not read from a blob %s", (_, blob) => {
    expect(() => new UntypedObject(blob)).toThrow();
    expect(untypedObjectOf(blob)).toBeUndefined();
  });

  it("is read from data that is not a map, and links to what that data links to, though no schema reads it", () => {
    const blob = new Bytes(hexToBytes(`da656f663f82da656f66215820${login.link.slice("sha256:".length)}f93c00`));
    const object = new UntypedObject(blob);
    expect(object.links).toEqual([login.link]);
    expect(() => login.dataOf(object)).toThrow(/map of its fields/);
    expect(() => new TypedObject(blob, login)).toThrow(/map of its fields/);
    expect(objectFitting(blob, login)).toBeUndefined();
  });

  it("links to its descriptor and then to each link in its data", () => {
    const object = encodeObject(namedSchema, { $schema: "named", schema: new LinkValue(login.link) });
    expect(new UntypedObject(object).links).toEqual([namedSchema.link, login.link]);
  });
});

describe("an untyped object read from an item of a CBOR sequence", () => {
  const pointer = encodeSchema({ title: "Pointer", fields: { to: { type: "link" } } });
  const photo = new Bytes(Uint8Array.of(0x89, 0x50, 0x4e, 0x47));
  const written = encodeObject(pointer, { to: new LinkValue(photo.link) });

  it("links to what its data links to, reads as fields by its schema, and has a closure that holds them", async () => {
    const [item] = cborSequenceIn(written.bytes) ?? [];
    assert.exists(item);
    const object = untypedObjectIn(item);
    assert.exists(object);
    expect(object.links).toEqual([pointer.link, photo.link]);
    expect(new TypedObject(object, pointer).data).toEqual({ to: new LinkValue(photo.link) });
    const reader = new Map<Link<unknown>, Bytes<unknown>>(
      [object, photo, ...pointer.blobs].map((blob) => [blob.link, blob]),
    );
    expect([...(await Closure.readFrom(reader, object.link)).blobs.keys()]).toContain(photo.link);
  });

  it("is read of such an item alone, and not of a tag that cbor2 decodes by other options", () => {
    const tag = decode(written.bytes, { ignoreGlobalTags: true, saveOriginal: true });
    expect(tag).toBeInstanceOf(Tag);
    // @ts-expect-error: a tag is not an item of a sequence read by this package, whose maps keep every entry.
    expect(() => untypedObjectIn(tag as Tag)).toThrow();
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
    const blob = new Bytes(objectFormat.encode(new ObjectValue(login.link, { v: 1 })));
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
    const blob = new Bytes(objectFormat.encode(new ObjectValue(login.link, { v: 1 })));
    expect(await readObjectFitting({ get: async () => blob }, blob.link, login)).toBeUndefined();
  });

  it("is refused where the reader gives no blob", async () => {
    const { link } = encodeObject(login, greeting);
    await expect(readObjectFitting({ get: async () => undefined }, link, login)).rejects.toThrow(AbsentBlob);
  });
});

test("an object read with a schema decoded from the same bytes keeps its link", () => {
  const object = encodeObject(login, greeting);
  const schema = new SchemaObject(new Bytes(login.bytes));
  expect(new TypedObject(object, schema).link).toBe(object.link);
});
