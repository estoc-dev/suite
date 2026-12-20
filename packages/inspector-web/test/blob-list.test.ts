import { encodeMarkdownBody, markdownBodySchema } from "@estoc/blog";
import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { Blob, DataObject, encodeObject, LinkValue, schemaRoot } from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import { assert, describe, expect, it } from "vitest";
import { blobListOf } from "../src/blob-list.ts";

const noteSchema = schema("Note", { text: string(), replies: array(link()) });
const photo = new Blob(new TextEncoder().encode("a photo"));
const reply = encodeObject(noteSchema, { text: "a reply", replies: [new LinkValue(photo.link)] });
const note = encodeObject(noteSchema, { text: "a note", replies: [new LinkValue(reply.link)] });
const stray = new Blob(new TextEncoder().encode("a stray blob"));

const listOf = (root: DataObject, blobs: Iterable<Blob>) =>
  blobListOf(decodeBundle(encodeBundle(root.link, [root, ...blobs])));

describe("the blob list of a bundle", () => {
  it("has the root, then the blobs as the bundle carries them", async () => {
    const blobs = await listOf(note, [photo, reply]);
    expect(blobs.map(({ blob }) => blob.link)).toEqual([note.link, photo.link, reply.link]);
    expect(blobs.map(({ isRoot }) => isRoot)).toEqual([true, false, false]);
  });

  it("has what each blob reads as through the bundle", async () => {
    const blobs = await listOf(note, [photo, ...noteSchema.blobs]);
    expect(blobs.map(({ inspection }) => inspection)).toEqual([note, photo, noteSchema, new Blob(schemaRoot.bytes)]);
  });

  it("checks an object whose schema the bundle leaves out by the schema the page holds, and says it is lent", async () => {
    const body = encodeMarkdownBody("a *word*");
    const [listed] = await listOf(body, []);
    assert.exists(listed);
    assert.instanceOf(listed.inspection, DataObject);
    expect(listed.inspection.schema).toBe(markdownBodySchema);
    expect(listed.isSchemaLent).toBe(true);
    expect((await listOf(body, markdownBodySchema.blobs)).map(({ isSchemaLent }) => isSchemaLent)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("reaches from the root the blobs that links in data and the schemas named lead to", async () => {
    const blobs = await listOf(note, [reply, photo, ...noteSchema.blobs]);
    expect(blobs.map(({ blob }) => blob.link)).toEqual([
      note.link,
      reply.link,
      photo.link,
      noteSchema.link,
      schemaRoot.link,
    ]);
    expect(blobs.map(({ isReachedFromRoot }) => isReachedFromRoot)).toEqual([true, true, true, true, true]);
  });

  it("does not reach a blob that nothing in the bundle links to", async () => {
    const blobs = await listOf(note, [reply, stray]);
    expect(blobs.map(({ isReachedFromRoot }) => isReachedFromRoot)).toEqual([true, true, false]);
  });

  it("does not reach a blob through one that the bundle leaves out", async () => {
    const blobs = await listOf(note, [photo]);
    expect(blobs.map(({ isReachedFromRoot }) => isReachedFromRoot)).toEqual([true, false]);
  });

  // why: an object of this many links takes longer to read than a test is given where others run beside it.
  it("reaches from an object that links to one blob more times than a call takes arguments", {
    timeout: 60_000,
  }, async () => {
    const album = encodeObject(noteSchema, {
      text: "an album",
      replies: Array.from({ length: 150_000 }, () => new LinkValue(photo.link)),
    });
    const blobs = await listOf(album, [photo, ...noteSchema.blobs]);
    expect(blobs.map(({ isReachedFromRoot }) => isReachedFromRoot)).toEqual([true, true, true, true]);
  });

  it("reaches each blob once where blobs link to the same one", async () => {
    const both = encodeObject(noteSchema, {
      text: "two replies",
      replies: [new LinkValue(reply.link), new LinkValue(reply.link), new LinkValue(note.link)],
    });
    const blobs = await listOf(both, [note, reply]);
    expect(blobs.map(({ isReachedFromRoot }) => isReachedFromRoot)).toEqual([true, true, true]);
  });
});
