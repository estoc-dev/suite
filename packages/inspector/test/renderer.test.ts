import {
  AbsentBlob,
  Blob,
  DataObject,
  encodeObject,
  LinkValue,
  MisfitObject,
  ObjectValue,
  objectFormat,
} from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import { type Renderer, Renderers, type Rendering, UncheckedObject } from "../src/index.ts";
import { readerOf } from "./fixtures.ts";

const replySchema = schema("Reply", { text: string() });
const noteSchema = schema("Note", { text: string(), reply: link() });
const reply = encodeObject(replySchema, { text: "a reply" });
const note = encodeObject(noteSchema, { text: "a note", reply: new LinkValue(reply.link) });
const misfitNote = new Blob(objectFormat.encode(new ObjectValue(noteSchema.link, { text: 7 })));

type TextRenderer<T, S extends typeof noteSchema | typeof replySchema> = Renderer<void, string, T, S>;

const replyRenderer: TextRenderer<string, typeof replySchema> = {
  name: "a reply",
  schema: replySchema,
  read: async ({ data }) => data.text,
  viewOf: (text) => ({ view: text }),
};

const noteRenderer: TextRenderer<{ text: string; reply: Rendering<void, string> }, typeof noteSchema> = {
  name: "a note",
  schema: noteSchema,
  read: async ({ data }, { embed }) => ({ text: data.text, reply: await embed(data.reply.link) }),
  viewOf: ({ text }) => ({ view: text }),
};

const renderers = new Renderers([noteRenderer, replyRenderer]);

describe("the rendering of a link", () => {
  it("is the object it leads to, read by the renderer of its schema", async () => {
    const reader = readerOf(reply, ...replySchema.blobs);
    expect(await renderers.read(reply.link, reader)).toEqual({
      link: reply.link,
      inspection: reply,
      isSchemaLent: false,
      reading: { kind: "read", renderer: replyRenderer, value: "a reply" },
    });
  });

  it("holds what the renderer embeds, read by the same renderers from the same reader", async () => {
    const reader = readerOf(note, reply, ...noteSchema.blobs, ...replySchema.blobs);
    const rendering = await renderers.read(note.link, reader);
    expect(rendering.reading).toEqual({
      kind: "read",
      renderer: noteRenderer,
      value: { text: "a note", reply: await renderers.read(reply.link, reader) },
    });
  });

  it("checks an object by the schema of its renderer, and says the schema is lent, where the reader gives no blob for it", async () => {
    const { inspection, isSchemaLent, reading } = await renderers.read(reply.link, readerOf(reply));
    assert.instanceOf(inspection, DataObject);
    expect(inspection.schema).toBe(replySchema);
    expect(isSchemaLent).toBe(true);
    expect(reading).toEqual({ kind: "read", renderer: replyRenderer, value: "a reply" });
  });

  it("holds the blob it lacks as what is embedded, where the reader gives none for the link", async () => {
    const rendering = await renderers.read(note.link, readerOf(note));
    expect(rendering.reading).toEqual({
      kind: "read",
      renderer: noteRenderer,
      value: {
        text: "a note",
        reply: { link: reply.link, inspection: new AbsentBlob(reply.link), isSchemaLent: false, reading: undefined },
      },
    });
  });

  it("is unread, with why, where the data does not fit the schema of its renderer", async () => {
    const { inspection, isSchemaLent, reading } = await renderers.read(misfitNote.link, readerOf(misfitNote));
    assert.instanceOf(inspection, MisfitObject);
    expect(isSchemaLent).toBe(true);
    expect(reading).toEqual({
      kind: "unread",
      renderer: noteRenderer,
      error: new Error('the data does not fit its schema: ["text"]: not a string; ["reply"]: left out'),
    });
  });

  it("is unread with what the renderer threw", async () => {
    const refusal = new Error("the signature does not verify");
    const refusing: TextRenderer<never, typeof replySchema> = { ...replyRenderer, read: () => Promise.reject(refusal) };
    expect(await new Renderers([refusing]).read(reply.link, readerOf(reply))).toMatchObject({
      reading: { kind: "unread", renderer: refusing, error: refusal },
    });
  });

  it("holds no reading, and lends no schema, for an object of a schema that no renderer takes", async () => {
    const other = encodeObject(schema("Other", { text: string() }), { text: "other" });
    const { inspection, isSchemaLent, reading } = await renderers.read(other.link, readerOf(other));
    assert.instanceOf(inspection, UncheckedObject);
    assert.instanceOf(inspection.schema, AbsentBlob);
    expect(isSchemaLent).toBe(false);
    expect(reading).toBeUndefined();
  });

  it("holds no reading for bytes that are not an object", async () => {
    const photo = new Blob(Uint8Array.of(0, 10, 255));
    expect(await renderers.read(photo.link, readerOf(photo))).toEqual({
      link: photo.link,
      inspection: photo,
      isSchemaLent: false,
      reading: undefined,
    });
  });
});

describe("renderers", () => {
  it("refuse two renderers of one schema", () => {
    expect(() => new Renderers([replyRenderer, { ...replyRenderer, name: "another reply" }])).toThrow(
      `${replySchema.link} is given two renderers`,
    );
  });
});
