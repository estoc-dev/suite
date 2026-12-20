import {
  AbsentBlob,
  Blob,
  Closure,
  DataObject,
  digestOf,
  encodeObject,
  type Link,
  LinkValue,
  MalformedObject,
  MisfitObject,
  ObjectValue,
  objectFormat,
  type Reader,
  SchemaObject,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import {
  inspectBlob,
  inspectedObjectOf,
  inspectLink,
  inspectObject,
  isObjectInspection,
  schemaOf,
  UncheckedObject,
} from "../src/index.ts";
import { objectWithBlobs, readerOf } from "./fixtures.ts";

const noteSchema = schema("Note", { text: string(), replies: array(link()), files: array(link()) });
const photo = new Blob(new TextEncoder().encode("a photo"));
const reply = encodeObject(noteSchema, { text: "a reply", replies: [], files: [] });
const note = encodeObject(noteSchema, {
  text: "a note",
  replies: [new LinkValue(reply.link)],
  files: [new LinkValue(photo.link)],
});
const closure = new Closure(note, [reply, photo, ...noteSchema.blobs]);

const objectOf = (schemaLink: Link<unknown>, data: ValueMap) =>
  new TaggedObject(new Blob(objectFormat.encode(new ObjectValue(schemaLink, data))));

describe("the inspection of a link", () => {
  it("is an AbsentBlob for the link where the reader holds no blob for it", async () => {
    const inspection = await inspectLink(note.link, readerOf());
    assert.instanceOf(inspection, AbsentBlob);
    expect(inspection.link).toBe(note.link);
  });

  it("is the blob where that does not say it is an object", async () => {
    expect(await inspectLink(photo.link, readerOf(photo))).toBe(photo);
  });

  it("is the blob of the schema root, which is text and no object", async () => {
    expect(await inspectLink(schemaRoot.link, readerOf(schemaRoot))).toBe(schemaRoot);
  });

  it("is malformed where the blob says it is an object and is not read as one", async () => {
    const cutShort = new Blob(note.bytes.slice(0, -1));
    const inspection = await inspectLink(cutShort.link, readerOf(cutShort));
    assert.instanceOf(inspection, MalformedObject);
    expect(inspection.blob).toBe(cutShort);
    expect(inspection.reason).toBe("the bytes are not a CBOR sequence");
  });

  it("is the inspection of the object where it leads to one", async () => {
    expect(await inspectLink(note.link, closure)).toEqual(await inspectObject(note));
  });

  it("leads to what the object links to through the same reader", async () => {
    const inspection = await inspectLink(note.link, closure);
    assert(isObjectInspection(inspection));
    const { links } = inspectedObjectOf(inspection);
    const linkedInspections = await Promise.all(links.map((link) => inspectLink(link, closure)));
    expect(linkedInspections).toEqual([noteSchema, photo, reply]);
    expect(linkedInspections.map(isObjectInspection)).toEqual([true, false, true]);
  });

  it("is of an object that reads what it links to of the reader, where the blob there reads nothing itself", async () => {
    const plainNote = new Blob(note.bytes);
    const inspection = await inspectLink(note.link, readerOf(plainNote, reply, photo, ...noteSchema.blobs));
    assert.instanceOf(inspection, DataObject);
    expect((await inspection.readLinkedBlob(reply.link)).link).toBe(reply.link);
    expect(await inspection.readLinkedBlob(photo.link)).toBe(photo);
  });
});

describe("the inspection of a blob", () => {
  it("is the blob where that does not say it is an object", async () => {
    expect(await inspectBlob(photo)).toBe(photo);
  });

  it("is the inspection of the object where it is one", async () => {
    expect(await inspectBlob(note)).toEqual(await inspectObject(note));
  });

  it("is refused of an object made of the blob alone, which reads no schema", async () => {
    await expect(inspectBlob(new Blob(note.bytes))).rejects.toThrow(AbsentBlob);
  });
});

describe("the inspection of an object", () => {
  it("is a data object of the schema it names where its data fits", async () => {
    const inspection = await inspectObject(new TaggedObject(note));
    assert.instanceOf(inspection, DataObject);
    expect(inspection).toEqual(note);
    expect(schemaOf(inspection)).toEqual(noteSchema);
  });

  it("is a schema object where it names the schema root", async () => {
    const inspection = await inspectObject(new TaggedObject(noteSchema));
    assert.instanceOf(inspection, SchemaObject);
    expect(inspection).toEqual(noteSchema);
    expect(schemaOf(inspection)).toBe(schemaRoot);
  });

  it("is a misfit with its data, its links and each problem where its data does not fit", async () => {
    const object = objectWithBlobs(
      objectOf(noteSchema.link, {
        text: { files: [{ photo: new LinkValue(photo.link) }] },
        replies: [new LinkValue(reply.link), "a reply"],
        files: [],
      }),
      reply,
      photo,
      ...noteSchema.blobs,
    );
    const inspection = await inspectObject(object);
    assert.instanceOf(inspection, MisfitObject);
    expect(schemaOf(inspection)).toEqual(noteSchema);
    expect(inspection.data).toMatchObject({ files: [] });
    expect(inspection.problems).toEqual([
      { path: ["text"], message: "not a string" },
      { path: ["replies", "1"], message: "not a link" },
    ]);
    expect(inspectedObjectOf(inspection)).toBe(object);
  });

  it("is a misfit with its links and no data where its data is not a map of fields", async () => {
    const linkBytes = (link: Link<unknown>) => [0xda, 0x65, 0x6f, 0x66, 0x21, 0x58, 0x20, ...digestOf(link)];
    // why: written out by hand, as nothing in the packages writes data that is not a map of fields.
    const listing = new TaggedObject(
      new Blob(
        Uint8Array.of(
          ...[0xda, 0x65, 0x6f, 0x66, 0x3f, 0x82],
          ...linkBytes(noteSchema.link),
          0x81,
          ...linkBytes(photo.link),
        ),
      ),
    );
    const inspection = await inspectObject(objectWithBlobs(listing, photo, ...noteSchema.blobs));
    assert.instanceOf(inspection, MisfitObject);
    expect(inspection.data).toBeUndefined();
    expect(inspection.reason).toMatch(/map of its fields/);
    expect(inspectedObjectOf(inspection).links).toEqual([noteSchema.link, photo.link]);
  });

  it("is a misfit of the schema root where it names that and no schema holds its data", async () => {
    const float = objectOf(schemaRoot.link, { title: "Float", fields: { value: { type: "float" }, at: 7 } });
    const inspection = await inspectObject(float);
    assert.instanceOf(inspection, MisfitObject);
    expect(schemaOf(inspection)).toBe(schemaRoot);
    expect(inspection.problems.map(({ path }) => path)).toEqual([
      ["fields", "at"],
      ["fields", "value", "type"],
    ]);
  });
});

describe("an object without a schema to check it", () => {
  async function uncheckedObject(object: TaggedObject, ...blobs: readonly Blob[]) {
    const held = objectWithBlobs(object, ...blobs);
    const inspection = await inspectObject(held);
    assert.instanceOf(inspection, UncheckedObject);
    expect(inspectedObjectOf(inspection)).toBe(held);
    return inspection;
  }

  it("has the blob it names as its schema, which is no object", async () => {
    const { schema } = await uncheckedObject(objectOf(photo.link, { text: "a note" }), photo);
    assert.instanceOf(schema, MalformedObject);
    expect(schema.blob).toBe(photo);
  });

  it.each([
    [
      "written to another schema than the root",
      new Closure(reply, noteSchema.blobs),
      `is written to ${noteSchema.link}, not to ${schemaRoot.link}`,
    ],
    [
      "written to the root whose document does not fit",
      new Closure(objectOf(schemaRoot.link, { title: "Float", fields: { value: { type: "float" } } }), [schemaRoot]),
      '["fields","value","type"]: not one of',
    ],
  ])("has the misfit of the schema root that it names as its schema, %s", async (_, named, reason) => {
    const { schema } = await uncheckedObject(objectOf(named.root.link, { text: "a note" }), ...named.blobs.values());
    assert.instanceOf(schema, MisfitObject);
    expect(schema.object.link).toBe(named.root.link);
    expect(schema.schema).toBe(schemaRoot);
    expect(schema.reason).toContain(reason);
  });
});

describe("a reader that fails as the schema is read", () => {
  it("fails the inspection, which reads the object once the reader gives the schema", async () => {
    const closed = new Error("the channel closed before the reply");
    let reads = 0;
    const closing: Reader = { get: (link) => (++reads === 2 ? Promise.reject(closed) : closure.get(link)) };
    await expect(inspectLink(note.link, closing)).rejects.toBe(closed);
    expect(await inspectLink(note.link, closing)).toEqual(note);
  });
});
