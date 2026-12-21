import { hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  Blob,
  CborSequence,
  Closure,
  DataObject,
  DecodedObject,
  encodeObject,
  encodeSchema,
  itemsOf,
  LinkValue,
  MisfitObject,
  ObjectValue,
  objectFormat,
  type Schema,
  SchemaObject,
  schemaRoot,
  TaggedObject,
  typeNameOf,
  type Value,
  type ValueMap,
} from "../src/index.ts";
import { documentHolding, schemaTaking } from "./documents.ts";

const loginDocument = documentHolding("Login", "audience", "nonce");
const login = encodeSchema(loginDocument);
const other = schemaTaking("title");
const objectOfDocument = (data: ValueMap) =>
  new TaggedObject(new Blob(objectFormat.encode(new ObjectValue(schemaRoot.link, data))), new Map());

describe("a schema object", () => {
  it("reads back what encodeSchema wrote, an object of its document whose type links to the schema root", () => {
    const read = new SchemaObject(new Blob(login.bytes));
    expect(read).toEqual(login);
    expect(read.link).toBe(login.link);
    expect({ title: read.title, fields: read.fields }).toEqual(loginDocument);
    expect(read.type).toBe(schemaRoot.link);
  });

  it("reads a schema from an object made of its document", () => {
    expect(new SchemaObject(objectOfDocument(loginDocument)).link).toBe(login.link);
  });

  it.each<[string, ValueMap]>([
    ["no fields at all", { title: "Note", fields: {} }],
    ["an array", { title: "Note", fields: { tags: { type: "array", items: { type: "string" } } } }],
    ["a set", { title: "Note", fields: { parents: { type: "set", items: { type: "link" } } } }],
    ["an optional field", { title: "Note", fields: { more: { type: "bytes", optional: true } } }],
    [
      "a field of any name, as an object keeps none for its type",
      { title: "Note", fields: { $schema: { type: "string" }, schema: { type: "link" } } },
    ],
  ])("reads a schema with %s", (_, data) => {
    const object = objectOfDocument(data);
    expect(new SchemaObject(object).bytes).toEqual(object.bytes);
  });

  it.each<[string, Blob, RegExp]>([
    ["bytes that are no object", new Blob(new TextEncoder().encode('{"title":"Login","fields":{}}')), /./],
    [
      "an object of another type, though its data is a title and fields",
      new Blob(objectFormat.encode(new ObjectValue(login.link, loginDocument))),
      /is written to/,
    ],
  ])("is not read of %s", (_, blob, reason) => {
    expect(() => new SchemaObject(blob)).toThrow(reason);
  });

  it("links to the schema root alone, so its closure is the two of them", async () => {
    expect(login.links).toEqual([schemaRoot.link]);
    expect([...(await Closure.readFrom(login)).blobs.keys()]).toEqual([login.link, schemaRoot.link]);
  });

  it("is encoded in 83 bytes for a title and one string field", () => {
    expect(encodeSchema({ title: "Chat", fields: { text: { type: "string" } } }).bytes).toHaveLength(83);
  });

  it("is not read as a data object of another schema", () => {
    expect(() => new DataObject(login, other)).toThrow(/is written to/);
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
    expect(() => new DecodedObject(schemaRoot)).toThrow();
  });

  it("is the schema of schemas", () => {
    expect(schemaRoot.title).toBe("Estoc Schema");
    expect(schemaRoot.checkObject(login)).toEqual(login);
    expect(schemaRoot.checkObject(login)).toBeInstanceOf(SchemaObject);
  });

  it("is the schema of no data object at compile time", () => {
    expectTypeOf(schemaRoot).not.toExtend<DataObject["schema"]>();
    expectTypeOf(schemaRoot).not.toExtend<ConstructorParameters<typeof DataObject>[1]>();
  });

  it("has the link that Python's hashlib gives the bytes of the text", () => {
    expect(schemaRoot.link).toBe("sha256:dc0e3c46d60fe76f4334340f20e5db601d2b99808564830f21dcdad5ad922d78");
  });
});

describe("the document of a schema object", () => {
  const note = (fields: Value) => ({ title: "Note", fields });

  it.each<[string, ValueMap, readonly string[]]>([
    ["without a title", { fields: {} }, ['["title"]: left out']],
    ["whose title is not a string", { title: 1, fields: {} }, ['["title"]: not a string']],
    ["without fields", { title: "Note" }, ['["fields"]: left out']],
    ["whose fields are an array", note([]), ['["fields"]: not a map']],
    ["whose fields are a number", note(7), ['["fields"]: not a map']],
    [
      "with another member",
      { title: "Note", fields: {}, description: "A note." },
      ['["description"]: not a field of the schema'],
    ],
    ["with a field that is a type by name", note({ text: "string" }), ['["fields","text"]: not a map']],
    [
      "with a field that is a link, which no place in a document takes",
      note({ text: new LinkValue(login) }),
      ['["fields","text"]: not a map'],
    ],
    ["with a field of no type", note({ text: {} }), ['["fields","text"]: holds no type']],
    [
      "with a field of a type that is none of the seven",
      note({ at: { type: "number" } }),
      ['["fields","at","type"]: not one of array, set, link, bytes, integer, string, boolean'],
    ],
    [
      "with a field of a type that is named as what every object inherits",
      note({ at: { type: "constructor", format: "date" } }),
      [
        '["fields","at","type"]: not one of array, set, link, bytes, integer, string, boolean',
        '["fields","at","format"]: its type has no format',
      ],
    ],
    [
      "with a field whose type is a map",
      note({ at: { type: { toString: 1 }, format: "date" } }),
      [
        '["fields","at","type"]: not one of array, set, link, bytes, integer, string, boolean',
        '["fields","at","format"]: its type has no format',
      ],
    ],
    [
      "with a field holding another member",
      note({ text: { type: "string", title: "Text" } }),
      ['["fields","text","title"]: not a member of a type'],
    ],
    [
      "with an array that says no items",
      note({ tags: { type: "array" } }),
      ['["fields","tags"]: does not say what its items are'],
    ],
    [
      "with a set that says no items",
      note({ tags: { type: "set" } }),
      ['["fields","tags"]: does not say what its items are'],
    ],
    [
      "with an array whose items are a type by name",
      note({ tags: { type: "array", items: "string" } }),
      ['["fields","tags","items"]: not a map'],
    ],
    [
      "with an array of arrays",
      note({ rows: { type: "array", items: { type: "array", items: { type: "string" } } } }),
      [
        '["fields","rows","items","type"]: not one of link, bytes, integer, string, boolean',
        '["fields","rows","items","items"]: not a member of a type',
      ],
    ],
    [
      "with a set of sets",
      note({ rows: { type: "set", items: { type: "set" } } }),
      ['["fields","rows","items","type"]: not one of link, bytes, integer, string, boolean'],
    ],
    [
      "with an optional array",
      note({ tags: { type: "array", items: { type: "string" }, optional: true } }),
      ['["fields","tags","optional"]: an array or a set may hold no items, so it is not optional'],
    ],
    [
      "with an optional set",
      note({ tags: { type: "set", items: { type: "string" }, optional: true } }),
      ['["fields","tags","optional"]: an array or a set may hold no items, so it is not optional'],
    ],
    [
      "with items in what is not an array",
      note({ text: { type: "string", items: { type: "string" } } }),
      ['["fields","text","items"]: only an array or a set has items'],
    ],
    [
      "with a format that its type has not",
      note({ at: { type: "integer", format: "unix-seconds" } }),
      ['["fields","at","format"]: not one of unix-milliseconds'],
    ],
    [
      "with a format on a type that has none",
      note({ nonce: { type: "bytes", format: "unix-milliseconds" } }),
      ['["fields","nonce","format"]: its type has no format'],
    ],
    [
      "with a field marked optional with false",
      note({ text: { type: "string", optional: false } }),
      ['["fields","text","optional"]: not true'],
    ],
    [
      "with optional items",
      note({ tags: { type: "array", items: { type: "string", optional: true } } }),
      ['["fields","tags","items","optional"]: not a member of a type'],
    ],
    [
      "with several fields that are no type",
      { title: 1, fields: { at: { type: "number" }, text: { type: "string" }, tags: 7 } },
      [
        '["title"]: not a string',
        '["fields","at","type"]: not one of array, set, link, bytes, integer, string, boolean',
        '["fields","tags"]: not a map',
      ],
    ],
  ])("is refused %s, for each of its problems", (_, data, problems) => {
    expect(() => new SchemaObject(objectOfDocument(data))).toThrow(
      new Error(`the data does not fit its schema: ${problems.join("; ")}`),
    );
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

describe("an object checked against a schema", () => {
  const taggedObjectHolding = (schema: Schema, data: ValueMap) =>
    new TaggedObject(new Blob(objectFormat.encode(new ObjectValue(schema.link, data))), new Map());

  it("is a data object of the schema where its data fits", () => {
    const data = { audience: "https://app.estoc.dev", nonce: "6f1c" };
    const object = login.checkObject(taggedObjectHolding(login, data));
    expect(object).toBeInstanceOf(DataObject);
    expect(object).toMatchObject({ data, schema: login });
  });

  it("is a misfit that holds its data and a problem for each member or field that does not fit", () => {
    const object = taggedObjectHolding(login, { audience: "https://app.estoc.dev", more: 1 });
    const misfit = login.checkObject(object);
    expect(misfit).toEqual(
      new MisfitObject(object, login, { audience: "https://app.estoc.dev", more: 1 }, [
        { path: ["more"], message: "not a field of the schema" },
        { path: ["nonce"], message: "left out" },
      ]),
    );
    expect(misfit).toHaveProperty("reason", '["more"]: not a field of the schema; ["nonce"]: left out');
  });

  it("is a misfit without data where it is written to another schema, though it fits that one", () => {
    const object = encodeObject(other, { title: "Login" });
    const reason = `the object is written to ${other.link}, not to ${login.link}`;
    const misfit = login.checkObject(object);
    expect(misfit).toEqual(new MisfitObject(object, login, undefined, [{ path: [], message: reason }]));
    expect(misfit).toHaveProperty("reason", reason);
    expect(other.checkObject(object)).toEqual(object);
  });

  it("is a misfit without data where its data is not a map of fields", () => {
    const listing = new TaggedObject(
      new Blob(hexToBytes(`da656f663f82da656f66215820${login.link.slice("sha256:".length)}80`)),
      new Map(),
    );
    expect(login.checkObject(listing)).toMatchObject({
      data: undefined,
      problems: [{ path: [], message: expect.stringContaining("map of its fields") }],
    });
  });

  // why: written out by hand, as nothing in the package writes a value that no field holds.
  it.each([
    ["null", "f6", "not a value of the fields of an object"],
    ["a float", "f93e00", "a number is an integer of magnitude up to 2^53 - 1"],
    ["a tag other than that of a link", "c100", "the fields of an object hold no tag but that of a link"],
    ["a map with a key that is no string", "a10000", "the keys of a map are strings"],
  ])("is a misfit without data where a value in it is %s, with the path to that value", (_, hex, message) => {
    const tagged = new TaggedObject(
      new Blob(hexToBytes(`da656f663f82da656f66215820${login.link.slice("sha256:".length)}a1656e6f6e63658200${hex}`)),
      new Map(),
    );
    const problems = [{ path: ["nonce", "1"], message }];
    expect(login.checkObject(tagged)).toEqual(new MisfitObject(tagged, login, undefined, problems));
    expect(() => new DataObject(tagged, login)).toThrow(`["nonce","1"]: ${message}`);
  });

  it("is a misfit whose reason tells a field with a slash in its name from an item of another field", () => {
    const paths = encodeSchema({
      title: "Paths",
      fields: { a: { type: "array", items: { type: "string" } }, "a/0": { type: "string" } },
    });
    expect(paths.checkObject(taggedObjectHolding(paths, { a: [7], "a/0": 8 }))).toHaveProperty(
      "reason",
      '["a","0"]: not a string; ["a/0"]: not a string',
    );
  });

  it("is a misfit of the schema root where it is written to it and its document does not fit", () => {
    const float = taggedObjectHolding(schemaRoot, { title: "Float", fields: { v: { type: "float" } } });
    expect(schemaRoot.checkObject(float)).toMatchObject({
      schema: schemaRoot,
      data: { title: "Float" },
      problems: [{ path: ["fields", "v", "type"], message: expect.stringContaining("not one of") }],
    });
  });
});

describe("an object of a schema", () => {
  it("is read from the tagged object, without decoding its bytes again", () => {
    const data = { audience: "a", nonce: "read of an item" };
    const object = new TaggedObject(
      new DecodedObject(new CborSequence(objectFormat.encode(new ObjectValue(login.link, data))).onlyItem),
      new Map(),
    );
    const decode = vi.spyOn(objectFormat, "decode");
    expect(new DataObject(object, login).data).toEqual(data);
    expect(decode).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
