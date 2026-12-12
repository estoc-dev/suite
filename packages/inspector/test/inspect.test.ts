import {
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
  rootSchema,
  type ValueMap,
} from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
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
const photo = new TextEncoder().encode("a photo");
const reply = encodeObject(noteSchema, { text: "a reply", replies: [], files: [] });
const note = encodeObject(noteSchema, {
  text: "a note",
  replies: [new LinkValue(reply.link)],
  files: [new LinkValue(linkOf(photo))],
});

function objectOf(schemaLink: Link<unknown>, data: ValueMap): Uint8Array {
  return objectFormat.encode(new ObjectValue(schemaLink, data));
}

async function inspectedObject(bytes: Uint8Array, ...others: readonly Uint8Array[]) {
  const inspection = await inspect(linkOf(bytes), readerOf(bytes, ...others));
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
    expect(await inspect(linkOf(photo), readerOf(photo))).toEqual({ kind: "bytes", link: linkOf(photo), bytes: photo });
  });
});

describe("an object", () => {
  it("gives its data, and each link in it with its place", async () => {
    const { link, bytes, data, links } = await inspectedObject(note.bytes, ...noteSchema.blobs);
    expect({ link, bytes, data }).toEqual({ link: note.link, bytes: note.bytes, data: note.data });
    expect(links).toEqual([
      { path: "#/files/0", link: linkOf(photo) },
      { path: "#/replies/0", link: reply.link },
    ]);
  });

  it("gives its links as walking its data meets them, a member named 10 before one named a", async () => {
    const photoLink = new LinkValue(linkOf(photo));
    const listSchema = schema("List", { a: link(), 10: link() });
    const list = encodeObject(listSchema, { a: photoLink, 10: photoLink });
    const { data, links, schema: namedSchema } = await inspectedObject(list.bytes, ...listSchema.blobs);
    expect(namedSchema).toMatchObject({ kind: "schema", problems: [] });
    expect(Object.keys(data)).toEqual(["10", "a"]);
    expect(links.map(({ path }) => path)).toEqual(["#/10", "#/a"]);
  });

  it("gives a link at any depth, also where its schema has no field of that type", async () => {
    const photoLink = new LinkValue(linkOf(photo));
    const misfit = objectOf(noteSchema.link, { text: { files: [{ photo: photoLink }] }, 10: [photoLink] });
    const { links } = await inspectedObject(misfit, ...noteSchema.blobs);
    expect(links).toEqual([
      { path: "#/10/0", link: linkOf(photo) },
      { path: "#/text/files/0/photo", link: linkOf(photo) },
    ]);
  });

  it("gives the title and the fields of the schema it names, with no problems when its data fits", async () => {
    const { schema } = await inspectedObject(note.bytes, ...noteSchema.blobs);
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
    expect(links).toEqual([{ path: "#/replies/0", link: reply.link }]);
  });

  it("gives its data and links when the reader does not give its schema", async () => {
    const { data, links, schema } = await inspectedObject(note.bytes);
    expect(data).toEqual(note.data);
    expect(links).toHaveLength(2);
    expect(schema).toEqual({ kind: "absent", link: noteSchema.link });
  });

  it("leads to what it links to through the same reader", async () => {
    const reader = readerOf(note.bytes, reply.bytes, photo, ...noteSchema.blobs);
    const inspection = await inspect(note.link, reader);
    const links = inspection.kind === "object" ? inspection.links : [];
    const kinds = await Promise.all(links.map(async ({ link }) => (await inspect(link, reader)).kind));
    expect(kinds).toEqual(["bytes", "object"]);
  });
});

describe("the schema an object names", () => {
  async function refusalOf(bytes: Uint8Array, ...others: readonly Uint8Array[]) {
    const { data, schema } = await inspectedObject(bytes, ...others);
    expect(data).toEqual({ text: "a note" });
    if (schema.kind !== "refused") throw new Error(`read as ${schema.kind}`);
    return { link: schema.link, message: String(schema.error) };
  }

  it("is refused when it is bytes", async () => {
    const { link } = await refusalOf(objectOf(linkOf(photo), { text: "a note" }), photo);
    expect(link).toBe(linkOf(photo));
  });

  it("is refused when it is an object written to another schema than the root schema", async () => {
    const named = objectOf(reply.link, { text: "a note" });
    const { link, message } = await refusalOf(named, reply.bytes);
    expect(link).toBe(reply.link);
    expect(message).toContain(`the object is written to ${noteSchema.link}, not to ${rootSchema.link}`);
  });

  it("is refused when it is written to the root schema and does not fit it", async () => {
    const float = objectOf(rootSchema.link, { title: "Float", fields: { value: { type: "float" } } });
    const { link, message } = await refusalOf(objectOf(linkOf(float), { text: "a note" }), float);
    expect(link).toBe(linkOf(float));
    expect(message).toContain("#/fields/value/type: not one of");
  });
});

describe("a schema", () => {
  it("is an object written to the root schema, with no links in its data", async () => {
    const { data, links, schema } = await inspectedObject(noteSchema.bytes, rootSchema.bytes);
    expect(data).toEqual(noteDocument);
    expect(links).toEqual([]);
    expect(schema).toEqual({
      kind: "schema",
      link: rootSchema.link,
      title: "Estoc Schema",
      fields: undefined,
      problems: [],
    });
  });

  it("lists what in its data no schema holds, each with its place", async () => {
    const { schema } = await inspectedObject(
      objectOf(rootSchema.link, { title: "Float", fields: { value: { type: "float" }, at: 7 } }),
      rootSchema.bytes,
    );
    expect(schema).toMatchObject({
      kind: "schema",
      problems: [
        "#/fields/at: not a map",
        "#/fields/value/type: not one of array, set, link, bytes, integer, string, boolean",
      ],
    });
  });
});

describe("the root schema", () => {
  it("is bytes, as it is text and no object", async () => {
    const { link, bytes } = rootSchema;
    expect(await inspect(link, readerOf(bytes))).toEqual({ kind: "bytes", link, bytes });
  });
});
