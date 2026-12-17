import {
  Blob,
  type DataObject,
  digestOf,
  encodeObject,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
  type Reader,
  SchemaObject,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import { describe, expect, expectTypeOf, it } from "vitest";
import { inspect } from "../src/index.ts";
import { readerOf } from "./fixtures.ts";

const noteSchema = schema("Note", { text: string(), replies: array(link()), files: array(link()) });
const noteDocument = {
  title: "Note",
  fields: {
    text: { type: "string" },
    replies: { type: "array", items: { type: "link" } },
    files: { type: "array", items: { type: "link" } },
  },
};
const photo = new Blob(new TextEncoder().encode("a photo"));
const reply = encodeObject(noteSchema, { text: "a reply", replies: [], files: [] });
const note = encodeObject(noteSchema, {
  text: "a note",
  replies: [new LinkValue(reply.link)],
  files: [new LinkValue(photo.link)],
});

function objectOf(schemaLink: Link<unknown>, data: ValueMap): Blob<never> {
  return new Blob(objectFormat.encode(new ObjectValue(schemaLink, data)));
}

async function inspectedObject(blob: Blob<unknown>, ...others: readonly Blob<unknown>[]) {
  const inspection = await inspect(blob.link, readerOf(blob, ...others));
  if (inspection.kind !== "object") throw new Error(`read as ${inspection.kind}`);
  return inspection;
}

describe("a link the reader gives no blob for", () => {
  it("is absent", async () => {
    expect(await inspect(note.link, readerOf())).toEqual({ kind: "absent", link: note.link });
  });
});

describe("a blob that is not an object", () => {
  it("is bytes", async () => {
    expect(await inspect(photo.link, readerOf(photo))).toEqual({ kind: "bytes", link: photo.link, blob: photo });
  });
});

describe("an object", () => {
  it("gives its data, and its links, its descriptor first", async () => {
    const { link, blob, data, links } = await inspectedObject(note, ...noteSchema.blobs);
    expect({ link, blob, data }).toEqual({ link: note.link, blob: new TaggedObject(note), data: note.data });
    expect(links).toEqual([noteSchema.link, photo.link, reply.link]);
  });

  it("gives its links in the order of its bytes, a member named a before one named 10", async () => {
    const listSchema = schema("List", { a: link(), 10: link() });
    const list = encodeObject(listSchema, { a: new LinkValue(photo.link), 10: new LinkValue(reply.link) });
    const { data, links, schema: namedSchema } = await inspectedObject(list, ...listSchema.blobs);
    expect(namedSchema).toMatchObject({ kind: "schema", problems: [] });
    expect(Object.keys(data ?? {})).toEqual(["10", "a"]);
    expect(links).toEqual([listSchema.link, photo.link, reply.link]);
  });

  it("gives a link at any depth, also where its schema has no field of that type", async () => {
    const photoLink = new LinkValue(photo.link);
    const misfit = objectOf(noteSchema.link, { text: { files: [{ photo: photoLink }] }, 10: [photoLink] });
    const { links } = await inspectedObject(misfit, ...noteSchema.blobs);
    expect(links).toEqual([noteSchema.link, photo.link, photo.link]);
  });

  it("gives its links and no data where its data is not a map of fields, and lists that as a problem", async () => {
    const linkBytes = (link: Link<unknown>) => [0xda, 0x65, 0x6f, 0x66, 0x21, 0x58, 0x20, ...digestOf(link)];
    // why: written out by hand, as nothing in the packages writes data that is not a map of fields.
    const listing = new Blob(
      Uint8Array.of(0xda, 0x65, 0x6f, 0x66, 0x3f, 0x82, ...linkBytes(noteSchema.link), 0x81, ...linkBytes(photo.link)),
    );
    const { data, links, schema } = await inspectedObject(listing, ...noteSchema.blobs);
    expect(data).toBeUndefined();
    expect(links).toEqual([noteSchema.link, photo.link]);
    expect(schema).toMatchObject({ kind: "schema", problems: [expect.stringMatching(/^#: .*map of its fields/)] });
  });

  it("gives the title and the fields of the schema it names, with no problems when its data fits", async () => {
    const { schema } = await inspectedObject(note, ...noteSchema.blobs);
    expect(schema).toEqual({ kind: "schema", link: noteSchema.link, ...noteDocument, problems: [] });
  });

  it("lists what in its data does not fit, each with its place", async () => {
    const misfit = objectOf(noteSchema.link, {
      text: 1,
      replies: [new LinkValue(reply.link), "a reply"],
      files: [],
      by: "me",
    });
    const { links, schema } = await inspectedObject(misfit, ...noteSchema.blobs);
    expect(schema).toMatchObject({
      kind: "schema",
      problems: ["#/by: not a field of the schema", "#/text: not a string", "#/replies/1: not a link"],
    });
    expect(links).toEqual([noteSchema.link, reply.link]);
  });

  it("gives its links and no data when the reader does not give its schema, which alone reads the data", async () => {
    const { data, links, schema } = await inspectedObject(note);
    expect(data).toBeUndefined();
    expect(links).toHaveLength(3);
    expect(schema).toEqual({ kind: "absent", link: noteSchema.link });
  });

  it("leads to what it links to through the same reader", async () => {
    const reader = readerOf(note, reply, photo, ...noteSchema.blobs);
    const inspection = await inspect(note.link, reader);
    const links = inspection.kind === "object" ? inspection.links : [];
    const kinds = await Promise.all(links.map(async (link) => (await inspect(link, reader)).kind));
    expect(kinds).toEqual(["object", "bytes", "object"]);
  });
});

describe("the schema an object names", () => {
  async function refusalOf(blob: Blob<unknown>, ...others: readonly Blob<unknown>[]) {
    const { data, schema } = await inspectedObject(blob, ...others);
    expect(data).toBeUndefined();
    if (schema.kind !== "refused") throw new Error(`read as ${schema.kind}`);
    return { link: schema.link, message: String(schema.error) };
  }

  it("is refused when it is bytes", async () => {
    const { link } = await refusalOf(objectOf(photo.link, { text: "a note" }), photo);
    expect(link).toBe(photo.link);
  });

  it("is refused when it is an object whose descriptor differs from the schema root", async () => {
    const named = objectOf(reply.link, { text: "a note" });
    const { link, message } = await refusalOf(named, reply);
    expect(link).toBe(reply.link);
    expect(message).toContain(`${reply.link} is not a schema`);
  });

  it("is refused when it is of the schema root and its document does not fit", async () => {
    const float = objectOf(schemaRoot.link, { title: "Float", fields: { value: { type: "float" } } });
    const { link, message } = await refusalOf(objectOf(float.link, { text: "a note" }), float);
    expect(link).toBe(float.link);
    expect(message).toContain("#/fields/value/type: not one of");
  });

  it("is not refused when the reader fails as it reads it: the inspection fails, and reads the data once the reader gives it", async () => {
    const closed = new Error("the channel closed before the reply");
    const reader = readerOf(note, ...noteSchema.blobs);
    let reads = 0;
    const closing: Reader = { get: (link) => (++reads === 2 ? Promise.reject(closed) : reader.get(link)) };
    await expect(inspect(note.link, closing)).rejects.toBe(closed);
    expect(await inspect(note.link, closing)).toMatchObject({ kind: "object", data: note.data });
  });
});

describe("a schema", () => {
  it("is an object of the schema root, linking to the root alone, read with no blob for the root", async () => {
    const { data, links, schema } = await inspectedObject(noteSchema);
    expect(data).toEqual(noteDocument);
    expect(links).toEqual([schemaRoot.link]);
    expect(schema).toEqual({ kind: "root", link: schemaRoot.link, title: "Estoc Schema", problems: [] });
  });

  it("is given as a blob of some tagged object, whose link compares to that of a schema object", async () => {
    const { blob } = await inspectedObject(noteSchema);
    expect(blob.link === new SchemaObject(new TaggedObject(new Blob(noteSchema.bytes))).link).toBe(true);
    expectTypeOf(blob).not.toExtend<Blob<DataObject>>();
  });

  it("lists what in its data no schema holds, each with its place", async () => {
    const { schema } = await inspectedObject(
      objectOf(schemaRoot.link, { title: "Float", fields: { value: { type: "float" }, at: 7 } }),
      schemaRoot,
    );
    expect(schema).toMatchObject({
      kind: "root",
      problems: [
        "#/fields/at: not a map",
        "#/fields/value/type: not one of array, set, link, bytes, integer, string, boolean",
      ],
    });
  });
});

describe("the schema root", () => {
  it("is bytes, as it is text and no object", async () => {
    const { link } = schemaRoot;
    expect(await inspect(link, readerOf(schemaRoot))).toEqual({ kind: "bytes", link, blob: schemaRoot });
  });
});
