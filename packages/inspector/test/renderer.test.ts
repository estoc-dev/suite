import { AbsentBlob, Blob, encodeObject, LinkValue, ObjectValue, objectFormat } from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import { inspectLink, type RenderContext, type Renderer, Renderers } from "../src/index.ts";
import { readerOf } from "./fixtures.ts";

const noteSchema = schema("Note", { text: string(), reply: link() });
const reply = encodeObject(schema("Reply", { text: string() }), { text: "a reply" });
const note = encodeObject(noteSchema, { text: "a note", reply: new LinkValue(reply.link) });

const context: RenderContext<string> = {
  reader: readerOf(reply),
  linkView: (link) => `a link to ${link}`,
  embed: (link) => `what ${link} leads to`,
};

const noteRenderer: Renderer<DataOf<typeof noteSchema>, string> = {
  schema: noteSchema,
  viewOf: ({ data }, { linkView, embed }) => [data.text, linkView(data.reply.link), embed(data.reply.link)].join("\n"),
};

const readingRenderer: Renderer<DataOf<typeof noteSchema>, string> = {
  schema: noteSchema,
  async viewOf({ data }, { reader }) {
    const blob = await reader.get(data.reply.link);
    return `${data.text}, with a reply of ${blob?.bytes.length} bytes`;
  },
};

describe("the rendering of an object", () => {
  it("is the view its renderer makes of it, with the views the context gives for its links", async () => {
    expect(await new Renderers([noteRenderer]).render(note, context)).toEqual({
      schema: noteSchema,
      kind: "rendered",
      view: `a note\na link to ${reply.link}\nwhat ${reply.link} leads to`,
    });
  });

  it("is the view of a renderer that reads through the reader of the context", async () => {
    expect(await new Renderers([readingRenderer]).render(note, context)).toEqual({
      schema: noteSchema,
      kind: "rendered",
      view: `a note, with a reply of ${reply.bytes.length} bytes`,
    });
  });

  it("is what its renderer threw, where that made no view", async () => {
    const refusal = new Error("the signature does not verify");
    const refusing: Renderer<DataOf<typeof noteSchema>, string> = {
      schema: noteSchema,
      viewOf: () => Promise.reject(refusal),
    };
    expect(await new Renderers([refusing]).render(note, context)).toEqual({
      schema: noteSchema,
      kind: "unrendered",
      error: refusal,
    });
  });

  it("is nothing where no renderer takes the schema of the object", () => {
    expect(new Renderers([noteRenderer]).render(reply, context)).toBeUndefined();
  });
});

describe("the rendering of a link", () => {
  const renderers = new Renderers([noteRenderer]);
  const linkContext = (...blobs: readonly Blob[]) => ({ ...context, reader: readerOf(...blobs) });

  it("is of the object it leads to, though the reader lacks the schema that the renderer of the object holds", async () => {
    expect(await renderers.renderLink(note.link, linkContext(note))).toEqual({
      inspection: note,
      rendering: { schema: noteSchema, kind: "rendered", view: expect.stringMatching(/^a note\n/) },
    });
  });

  it.each([
    ["an object of a schema that no renderer takes", reply],
    ["an object whose data does not fit", new Blob(objectFormat.encode(new ObjectValue(noteSchema.link, { text: 7 })))],
    ["bytes that are not an object", new Blob(Uint8Array.of(0, 10, 255))],
  ])("is nothing, with the inspection of the link, where that leads to %s", async (_, blob) => {
    const reader = readerOf(blob);
    expect(await renderers.renderLink(blob.link, { ...context, reader })).toEqual({
      inspection: await inspectLink(blob.link, reader, renderers.schemas),
      rendering: undefined,
    });
  });

  it("is nothing, with the blob the reader lacks, where it gives none for the link", async () => {
    const { inspection, rendering } = await renderers.renderLink(note.link, linkContext());
    expect(rendering).toBeUndefined();
    assert.instanceOf(inspection, AbsentBlob);
  });
});

describe("renderers", () => {
  it("hold the schema of each, by its link", () => {
    expect(Array.from(new Renderers([noteRenderer]).schemas)).toEqual([[noteSchema.link, noteSchema]]);
  });

  it("refuse two that take one schema", () => {
    expect(() => new Renderers([noteRenderer, readingRenderer])).toThrow(`${noteSchema.link} is given two renderers`);
  });
});
