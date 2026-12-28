import {
  DecodedObject,
  decodeBlob,
  emptyScope,
  encodeObject,
  ObjectValue,
  objectFormat,
  readObject,
  Scope,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { type Embedding, type Renderer, Renderers } from "../src/renderer.ts";
import { objectWithBlobs } from "./fixtures.ts";

const replySchema = schema("Reply", { text: string() });
const noteSchema = schema("Note", { text: string(), reply: link() });
const reply = encodeObject(replySchema, { text: "a reply" });
const note = encodeObject(noteSchema, { text: "a note", reply });

const replyRenderer: Renderer<string, typeof replySchema> = {
  name: "a reply",
  schema: replySchema,
  read: async ({ data }) => data.text,
  viewOf: (text) => ({ view: text }),
};

const noteRenderer: Renderer<{ text: string; reply: Embedding }, typeof noteSchema> = {
  name: "a note",
  schema: noteSchema,
  read: async ({ data }, embed) => ({ text: data.text, reply: await embed(data.reply) }),
  viewOf: ({ text }) => ({ view: text }),
};

const renderers = new Renderers([noteRenderer, replyRenderer]);
const replyRendering = {
  inspection: reply,
  reading: { kind: "read", id: expect.any(Number), renderer: replyRenderer, value: "a reply" },
};

describe("the rendering of a blob by renderers", () => {
  it("is the object, read by the renderer of its schema", async () => {
    expect(await renderers.readRendering(reply)).toEqual(replyRendering);
  });

  it("holds what the renderer embeds, read by the same renderers", async () => {
    expect((await renderers.readRendering(note)).reading).toEqual({
      kind: "read",
      id: expect.any(Number),
      renderer: noteRenderer,
      value: {
        text: "a note",
        reply: { link: reply.link, rendering: { status: "fulfilled", value: replyRendering } },
      },
    });
  });

  it("reads what an object links to, and what the renderer embeds, of the scope the object is read of", async () => {
    const scope = await emptyScope.readExtended(
      [note, reply, noteSchema, replySchema, schemaRoot].map(({ bytes }) => decodeBlob(bytes)),
    );
    const read = await readObject(note.link, scope);
    expect((await renderers.readRendering(read)).reading).toEqual({
      kind: "read",
      id: expect.any(Number),
      renderer: noteRenderer,
      value: {
        text: "a note",
        reply: { link: reply.link, rendering: { status: "fulfilled", value: replyRendering } },
      },
    });
  });

  it("holds why what the renderer embeds could not be read, and is read still", async () => {
    const failure = new Error("the reply is not read");
    const scope = await emptyScope.readExtended([noteSchema, schemaRoot]);
    const scopeFailingAtReply = new Scope(async (link) => {
      if (link === reply.link) throw failure;
      return scope.get(link);
    });
    expect((await renderers.readRendering(new TaggedObject(note, scopeFailingAtReply))).reading).toEqual({
      kind: "read",
      id: expect.any(Number),
      renderer: noteRenderer,
      value: {
        text: "a note",
        reply: {
          link: reply.link,
          rendering: { status: "rejected", reason: failure },
        },
      },
    });
  });

  it("is another reading each time that one object is read", async () => {
    const readings = await Promise.all([reply, reply].map((blob) => renderers.readRendering(blob)));
    const ids = readings.map(({ reading }) => reading?.kind === "read" && reading.id);
    expect(new Set(ids).size).toBe(2);
  });

  it("is unread, with why, where the data does not fit the schema of its renderer", async () => {
    const misfit = new DecodedObject(objectFormat.encode(new ObjectValue(noteSchema.link, { text: 7 })));
    const object = objectWithBlobs(misfit, noteSchema, schemaRoot);
    expect((await renderers.readRendering(object)).reading).toEqual({
      kind: "unread",
      renderer: noteRenderer,
      error: new Error('the data does not fit its schema: ["text"]: not a string; ["reply"]: left out'),
    });
  });

  it("is unread with what the renderer threw", async () => {
    const refusal = new Error("the signature does not verify");
    const refusing: typeof replyRenderer = { ...replyRenderer, read: () => Promise.reject(refusal) };
    expect((await new Renderers([refusing]).readRendering(reply)).reading).toEqual({
      kind: "unread",
      renderer: refusing,
      error: refusal,
    });
  });

  it("holds no reading for an object of a schema that no renderer takes", async () => {
    const { inspection, reading } = await new Renderers([noteRenderer]).readRendering(reply);
    expect(inspection).toEqual(reply);
    expect(reading).toBeUndefined();
  });
});
