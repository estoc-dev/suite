import { describe, expect, it } from "vitest";
import {
  Bytes,
  decodeSchema,
  decodeSchemaObject,
  encodeObject,
  encodeSchema,
  itemsOf,
  LinkValue,
  ObjectValue,
  objectFormat,
  rootSchema,
  TypedObject,
  typeNameOf,
  UntypedObject,
  type Value,
  type ValueMap,
} from "../src/index.ts";
import { documentHolding, schemaTaking } from "./documents.ts";

const loginDocument = documentHolding("Login", "audience", "nonce");
const login = encodeSchema(loginDocument);
const other = schemaTaking("title");
const written = (data: ValueMap) => new Bytes(objectFormat.encode(new ObjectValue(rootSchema.link, data)));
const dataOf = (blob: Bytes<unknown>) => new UntypedObject(blob).data;

describe("decodeSchema", () => {
  it("reads the root schema and a schema object of their bytes, and refuses an object of another schema", () => {
    expect(decodeSchema(rootSchema)).toBe(rootSchema);
    expect(decodeSchema(login)).toEqual(login);
    expect(() => decodeSchema(new Bytes(encodeObject(login, { audience: "", nonce: "" }).bytes))).toThrow(
      /is written to/,
    );
  });
});

describe("decodeSchemaObject", () => {
  it("reads back what encodeSchema wrote, an object of its document written to the root schema", () => {
    const read = decodeSchemaObject(login);
    expect(read).toEqual(login);
    expect(read.link).toBe(login.link);
    expect(dataOf(read)).toEqual(loginDocument);
    expect({ title: read.title, fields: read.fields }).toEqual(loginDocument);
    expect(new UntypedObject(read).kind).toBe(rootSchema.link);
  });

  it("refuses the root schema, which has no fields", () => {
    expect(() => decodeSchemaObject(rootSchema)).toThrow();
  });

  it("reads a schema written out by hand", () => {
    expect(decodeSchemaObject(written(loginDocument)).link).toBe(login.link);
  });

  it.each<[string, ValueMap]>([
    ["no fields at all", { title: "Note", fields: {} }],
    ["an array", { title: "Note", fields: { tags: { type: "array", items: { type: "string" } } } }],
    ["a set", { title: "Note", fields: { parents: { type: "set", items: { type: "link" } } } }],
    ["an optional field", { title: "Note", fields: { more: { type: "bytes", optional: true } } }],
    [
      "a field of any name, as an object keeps none for its schema",
      { title: "Note", fields: { $schema: { type: "string" }, schema: { type: "link" } } },
    ],
  ])("reads a schema with %s", (_, data) => {
    const blob = written(data);
    expect(decodeSchemaObject(blob).bytes).toEqual(blob.bytes);
  });

  it.each<[string, Bytes<never>, RegExp]>([
    ["bytes that are no object", new Bytes(new TextEncoder().encode('{"title":"Login","fields":{}}')), /./],
    [
      "an object written to another schema, though its data is a title and fields",
      new Bytes(objectFormat.encode(new ObjectValue(login.link, loginDocument))),
      /is written to/,
    ],
  ])("refuses %s", (_, blob, reason) => {
    expect(() => decodeSchemaObject(blob)).toThrow(reason);
  });

  it("refuses at compile time the bytes of an object of another schema", () => {
    const object = encodeObject(other, { title: "Login" });
    // @ts-expect-error: the bytes are those of an object, not of a schema.
    expect(() => decodeSchemaObject(object)).toThrow(/is written to/);
  });
});

describe("a schema", () => {
  it("links to its root schema alone, so its closure is the two of them", () => {
    expect([...objectFormat.links(new UntypedObject(login))]).toEqual([rootSchema.link]);
    expect(login.blobs).toEqual([login, rootSchema]);
    expect(encodeSchema({ title: "Chat", fields: { text: { type: "string" } } }).bytes).toHaveLength(83);
  });

  it("is an object of its root schema, and of no other schema", () => {
    const blob = new Bytes(login.bytes);
    expect(new TypedObject(blob, rootSchema).data).toEqual(loginDocument);
    expect(() => new TypedObject(blob, other)).toThrow(/is written to/);
  });

  it("is one blob however its fields are ordered", () => {
    const one = encodeSchema({ title: "Note", fields: { text: { type: "string" }, at: { type: "integer" } } });
    const reordered = encodeSchema({ title: "Note", fields: { at: { type: "integer" }, text: { type: "string" } } });
    expect(reordered.link).toBe(one.link);
  });

  it("is another blob under another title", () => {
    expect(encodeSchema(documentHolding("Comment", "audience", "nonce")).link).not.toBe(login.link);
  });
});

describe("the root schema", () => {
  it("is the text of its title, and no object", () => {
    expect(rootSchema.title).toBe("Estoc Schema");
    expect(new TextDecoder("utf-8", { fatal: true }).decode(rootSchema.bytes)).toBe(rootSchema.title);
    expect(() => objectFormat.decode(rootSchema.bytes)).toThrow();
  });

  it("has the link that Python's hashlib gives the bytes of the text", () => {
    expect(rootSchema.link).toBe("sha256:dc0e3c46d60fe76f4334340f20e5db601d2b99808564830f21dcdad5ad922d78");
  });

  it("is its whole closure", () => {
    expect(rootSchema.blobs).toEqual([rootSchema]);
  });

  it("takes the document of a schema as data", () => {
    const { bytes, data } = encodeObject(rootSchema, loginDocument);
    expect(bytes).toEqual(login.bytes);
    expect(data).toEqual(loginDocument);
  });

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
  ])("tells each problem of a schema %s, which decodeSchemaObject refuses by them", (_, data, problems) => {
    expect(rootSchema.problemsIn(data)).toEqual(problems);
    expect(() => decodeSchemaObject(written(data))).toThrow(problems.join("; "));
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
