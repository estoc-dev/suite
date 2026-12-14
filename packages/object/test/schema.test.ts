import { assert, describe, expect, it, vi } from "vitest";
import {
  AbsentBlob,
  Bytes,
  cborSequenceIn,
  encodeObject,
  encodeSchema,
  itemsOf,
  LinkValue,
  ObjectValue,
  objectFormat,
  RefusedSchema,
  readSchemaOf,
  SchemaObject,
  schemaRoot,
  TypedObject,
  typeNameOf,
  UntypedObject,
  untypedObjectIn,
  type Value,
  type ValueMap,
} from "../src/index.ts";
import { documentHolding, schemaTaking } from "./documents.ts";

const loginDocument = documentHolding("Login", "audience", "nonce");
const login = encodeSchema(loginDocument);
const other = schemaTaking("title");
const blobOfDocument = (data: ValueMap) => new Bytes(objectFormat.encode(new ObjectValue(schemaRoot.link, data)));

describe("a schema object", () => {
  it("reads back what encodeSchema wrote, an object of its document whose descriptor is the schema root", () => {
    const read = new SchemaObject(new Bytes(login.bytes));
    expect(read).toEqual(login);
    expect(read.link).toBe(login.link);
    expect(read.data).toEqual(loginDocument);
    expect({ title: read.title, fields: read.fields }).toEqual(loginDocument);
    expect(read.descriptor).toBe(schemaRoot.link);
  });

  it("is not read of the schema root, which is no object", () => {
    expect(() => new SchemaObject(schemaRoot)).toThrow();
  });

  it("reads a schema written out by hand", () => {
    expect(new SchemaObject(blobOfDocument(loginDocument)).link).toBe(login.link);
  });

  it.each<[string, ValueMap]>([
    ["no fields at all", { title: "Note", fields: {} }],
    ["an array", { title: "Note", fields: { tags: { type: "array", items: { type: "string" } } } }],
    ["a set", { title: "Note", fields: { parents: { type: "set", items: { type: "link" } } } }],
    ["an optional field", { title: "Note", fields: { more: { type: "bytes", optional: true } } }],
    [
      "a field of any name, as an object keeps none for its descriptor",
      { title: "Note", fields: { $schema: { type: "string" }, schema: { type: "link" } } },
    ],
  ])("reads a schema with %s", (_, data) => {
    const blob = blobOfDocument(data);
    expect(new SchemaObject(blob).bytes).toEqual(blob.bytes);
  });

  it.each<[string, Bytes<never>, RegExp]>([
    ["bytes that are no object", new Bytes(new TextEncoder().encode('{"title":"Login","fields":{}}')), /./],
    [
      "an object with another descriptor, though its data is a title and fields",
      new Bytes(objectFormat.encode(new ObjectValue(login.link, loginDocument))),
      /is written to/,
    ],
  ])("is not read of %s", (_, blob, reason) => {
    expect(() => new SchemaObject(blob)).toThrow(reason);
  });

  it("is not read at compile time of an object of a schema", () => {
    const object = encodeObject(other, { title: "Login" });
    // @ts-expect-error: the bytes are those of an object of a schema, not of a schema.
    expect(() => new SchemaObject(object)).toThrow(/is written to/);
  });

  it("links to the schema root alone, so its closure is the two of them", () => {
    expect(login.links).toEqual([schemaRoot.link]);
    expect(login.blobs).toEqual([login, schemaRoot]);
  });

  it("is encoded in 83 bytes for a title and one string field", () => {
    expect(encodeSchema({ title: "Chat", fields: { text: { type: "string" } } }).bytes).toHaveLength(83);
  });

  it("is an object of the schema root alone, which reads its data as its document", () => {
    expect(login.schema).toBe(schemaRoot);
    expect(new TypedObject(new Bytes(login.bytes), schemaRoot).data).toEqual(loginDocument);
    expect(() => new TypedObject(new Bytes(login.bytes), other)).toThrow(/is written to/);
  });

  it("is one blob however its fields are ordered", () => {
    const one = encodeSchema({ title: "Note", fields: { text: { type: "string" }, at: { type: "integer" } } });
    const reorderedSchema = encodeSchema({
      title: "Note",
      fields: { at: { type: "integer" }, text: { type: "string" } },
    });
    expect(reorderedSchema.link).toBe(one.link);
  });

  it("is another blob under another title", () => {
    expect(encodeSchema(documentHolding("Comment", "audience", "nonce")).link).not.toBe(login.link);
  });
});

describe("the schema root", () => {
  it("is a text, and no object", () => {
    expect(new TextDecoder("utf-8", { fatal: true }).decode(schemaRoot.bytes)).toBe("Estoc Schema");
    expect(objectFormat.decode(schemaRoot.bytes)).toBeUndefined();
  });

  it("is the schema of schemas, and gives itself alone as its blobs", () => {
    expect(schemaRoot.title).toBe("Estoc Schema");
    expect(schemaRoot.blobs).toEqual([schemaRoot]);
    expect(schemaRoot.dataOf(login)).toEqual(loginDocument);
    expect(schemaRoot.problemsIn({ title: "Note" })).toEqual(["#/fields: left out"]);
    expect(() => schemaRoot.dataOf(encodeObject(other, { title: "Login" }))).toThrow(/is written to/);
  });

  it("has the link that Python's hashlib gives the bytes of the text", () => {
    expect(schemaRoot.link).toBe("sha256:dc0e3c46d60fe76f4334340f20e5db601d2b99808564830f21dcdad5ad922d78");
  });
});

describe("the document of a schema object", () => {
  const note = (fields: Value) => ({ title: "Note", fields });

  it.each<[string, ValueMap, readonly string[]]>([
    ["without a title", { fields: {} }, ["#/title: left out"]],
    ["whose title is not a string", { title: 1, fields: {} }, ["#/title: not a string"]],
    ["without fields", { title: "Note" }, ["#/fields: left out"]],
    ["whose fields are an array", note([]), ["#/fields: not a map"]],
    ["whose fields are a number", note(7), ["#/fields: not a map"]],
    [
      "with another member",
      { title: "Note", fields: {}, description: "A note." },
      ["#/description: not a field of the schema"],
    ],
    ["with a field that is a type by name", note({ text: "string" }), ["#/fields/text: not a map"]],
    [
      "with a field that is a link, which no place in a document takes",
      note({ text: new LinkValue(login.link) }),
      ["#/fields/text: not a map"],
    ],
    ["with a field of no type", note({ text: {} }), ["#/fields/text: holds no type"]],
    [
      "with a field of a type that is none of the seven",
      note({ at: { type: "number" } }),
      ["#/fields/at/type: not one of array, set, link, bytes, integer, string, boolean"],
    ],
    [
      "with a field of a type that is named as what every object inherits",
      note({ at: { type: "constructor", format: "date" } }),
      [
        "#/fields/at/type: not one of array, set, link, bytes, integer, string, boolean",
        "#/fields/at/format: its type has no format",
      ],
    ],
    [
      "with a field whose type is a map",
      note({ at: { type: { toString: 1 }, format: "date" } }),
      [
        "#/fields/at/type: not one of array, set, link, bytes, integer, string, boolean",
        "#/fields/at/format: its type has no format",
      ],
    ],
    [
      "with a field holding another member",
      note({ text: { type: "string", title: "Text" } }),
      ["#/fields/text/title: not a member of a type"],
    ],
    [
      "with an array that says no items",
      note({ tags: { type: "array" } }),
      ["#/fields/tags: does not say what its items are"],
    ],
    [
      "with a set that says no items",
      note({ tags: { type: "set" } }),
      ["#/fields/tags: does not say what its items are"],
    ],
    [
      "with an array whose items are a type by name",
      note({ tags: { type: "array", items: "string" } }),
      ["#/fields/tags/items: not a map"],
    ],
    [
      "with an array of arrays",
      note({ rows: { type: "array", items: { type: "array", items: { type: "string" } } } }),
      [
        "#/fields/rows/items/type: not one of link, bytes, integer, string, boolean",
        "#/fields/rows/items/items: not a member of a type",
      ],
    ],
    [
      "with a set of sets",
      note({ rows: { type: "set", items: { type: "set" } } }),
      ["#/fields/rows/items/type: not one of link, bytes, integer, string, boolean"],
    ],
    [
      "with an optional array",
      note({ tags: { type: "array", items: { type: "string" }, optional: true } }),
      ["#/fields/tags/optional: an array or a set may hold no items, so it is not optional"],
    ],
    [
      "with an optional set",
      note({ tags: { type: "set", items: { type: "string" }, optional: true } }),
      ["#/fields/tags/optional: an array or a set may hold no items, so it is not optional"],
    ],
    [
      "with items in what is not an array",
      note({ text: { type: "string", items: { type: "string" } } }),
      ["#/fields/text/items: only an array or a set has items"],
    ],
    [
      "with a format that its type has not",
      note({ at: { type: "integer", format: "unix-seconds" } }),
      ["#/fields/at/format: not one of unix-milliseconds"],
    ],
    [
      "with a format on a type that has none",
      note({ nonce: { type: "bytes", format: "unix-milliseconds" } }),
      ["#/fields/nonce/format: its type has no format"],
    ],
    [
      "with a field marked optional with false",
      note({ text: { type: "string", optional: false } }),
      ["#/fields/text/optional: not true"],
    ],
    [
      "with optional items",
      note({ tags: { type: "array", items: { type: "string", optional: true } } }),
      ["#/fields/tags/items/optional: not a member of a type"],
    ],
    [
      "with several fields that are no type",
      { title: 1, fields: { at: { type: "number" }, text: { type: "string" }, tags: 7 } },
      [
        "#/title: not a string",
        "#/fields/at/type: not one of array, set, link, bytes, integer, string, boolean",
        "#/fields/tags: not a map",
      ],
    ],
  ])("is refused %s, for each of its problems", (_, data, problems) => {
    expect(() => new SchemaObject(blobOfDocument(data))).toThrow(
      new Error(`the data does not fit its schema: ${problems.join("; ")}`),
    );
  });
});

describe("the problems in data", () => {
  it("are none where the data fits, and one for each member or field that does not", () => {
    expect(login.problemsIn({ audience: "https://app.estoc.dev", nonce: "6f1c" })).toEqual([]);
    expect(login.problemsIn({ audience: "https://app.estoc.dev", more: 1 })).toEqual([
      "#/more: not a field of the schema",
      "#/nonce: left out",
    ]);
  });
});

describe("the items of a field", () => {
  it("are what an array or a set holds", () => {
    expect(itemsOf({ type: "array", items: { type: "string" } })).toEqual({ type: "string" });
    expect(itemsOf({ type: "set", items: { type: "integer", format: "unix-milliseconds" } })).toEqual({
      type: "integer",
      format: "unix-milliseconds",
    });
  });

  it("are none where the field holds one value", () => {
    expect(itemsOf({ type: "link", optional: true })).toBeUndefined();
    expect(itemsOf({ type: "string" })).toBeUndefined();
  });
});

describe("the name of a type", () => {
  it("is the type as the schema writes it", () => {
    expect(typeNameOf({ type: "link" })).toBe("link");
  });

  it("says what an array or a set holds", () => {
    expect(typeNameOf({ type: "array", items: { type: "string" } })).toBe("array of string");
    expect(typeNameOf({ type: "set", items: { type: "link" } })).toBe("set of link");
  });
});

describe("the schema of an object", () => {
  const readerOf = (...blobs: readonly Bytes<unknown>[]) => new Map(blobs.map((blob) => [blob.link, blob]));
  const image = new Bytes(Uint8Array.of(0x89, 0x50, 0x4e, 0x47));

  it("is the schema root for a schema, read with no blob for the root", async () => {
    expect(await readSchemaOf(readerOf(), new UntypedObject(login))).toBe(schemaRoot);
  });

  it("is the schema its descriptor links to", async () => {
    const schema = await readSchemaOf(
      readerOf(login),
      new UntypedObject(encodeObject(login, { audience: "a", nonce: "n" })),
    );
    expect(schema).toEqual(login);
  });

  it.each<[string, Bytes<unknown>]>([
    ["bytes", image],
    ["an object of another schema", encodeObject(other, { title: "Login" })],
  ])("is refused where its descriptor links to %s, by an error that has the link", async (_, descriptor) => {
    const object = new UntypedObject(new Bytes(objectFormat.encode(new ObjectValue(descriptor.link, {}))));
    const reading = readSchemaOf(readerOf(descriptor), object);
    await expect(reading).rejects.toBeInstanceOf(RefusedSchema);
    await expect(reading).rejects.toMatchObject({
      link: descriptor.link,
      message: `${descriptor.link} is not a schema`,
    });
  });

  it("is refused where its descriptor is of the schema root and does not fit it", async () => {
    const float = new Bytes(
      objectFormat.encode(new ObjectValue(schemaRoot.link, { title: "Float", fields: { v: { type: "float" } } })),
    );
    const object = new UntypedObject(new Bytes(objectFormat.encode(new ObjectValue(float.link, {}))));
    const reading = readSchemaOf(readerOf(float), object);
    await expect(reading).rejects.toBeInstanceOf(RefusedSchema);
    await expect(reading).rejects.toThrow(/not one of/);
  });

  it("is not read where the blob of its descriptor is absent", async () => {
    const object = new UntypedObject(encodeObject(login, { audience: "a", nonce: "n" }));
    await expect(readSchemaOf(readerOf(), object)).rejects.toThrow(AbsentBlob);
  });

  it("is not read, and not refused, where the reader fails, whose error it passes on", async () => {
    const object = new UntypedObject(encodeObject(login, { audience: "a", nonce: "n" }));
    const closed = new Error("the channel closed before the reply");
    await expect(readSchemaOf({ get: () => Promise.reject(closed) }, object)).rejects.toBe(closed);
  });
});

describe("an object of a schema", () => {
  it("is read from the untyped object, without reading its bytes again", () => {
    // why: written by the format and read of an item, not by `encodeObject`, so that no decoded object is kept under its link and a reading of its bytes decodes them.
    const data = { audience: "a", nonce: "read of an item" };
    const [item] = cborSequenceIn(objectFormat.encode(new ObjectValue(login.link, data))) ?? [];
    assert.exists(item);
    const object = untypedObjectIn(item);
    assert.exists(object);
    const decode = vi.spyOn(objectFormat, "decode");
    expect(new TypedObject(object, login).data).toEqual(data);
    expect(decode).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
