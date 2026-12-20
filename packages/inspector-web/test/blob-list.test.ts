import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { Blob, Closure, type DataObject, encodeObject, LinkValue, schemaRoot } from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { blobListOf } from "../src/blob-list.ts";

const noteSchema = schema("Note", { text: string(), replies: array(link()) });
const photo = new Blob(new TextEncoder().encode("a photo"));
const reply = encodeObject(noteSchema, { text: "a reply", replies: [new LinkValue(photo.link)] });
const note = encodeObject(noteSchema, { text: "a note", replies: [new LinkValue(reply.link)] });
const stray = new Blob(new TextEncoder().encode("a stray blob"));

const listOf = (root: DataObject, blobs: Iterable<Blob>) => {
  const bundle = decodeBundle(encodeBundle(root.link, [root, ...blobs]));
  return blobListOf(new Closure(bundle.root, bundle.blobs()));
};

describe("the blob list of a closure", () => {
  it("has the root, then the blobs as links from it reach them", async () => {
    const blobs = await listOf(note, [photo, reply, ...noteSchema.blobs]);
    expect(blobs.map(({ blob }) => blob.link)).toEqual([
      note.link,
      noteSchema.link,
      reply.link,
      photo.link,
      schemaRoot.link,
    ]);
    expect(blobs.map(({ isRoot }) => isRoot)).toEqual([true, false, false, false, false]);
  });

  it("has what each blob reads as through the closure", async () => {
    const blobs = await listOf(note, [photo, reply, ...noteSchema.blobs]);
    expect(blobs.map(({ inspection }) => inspection)).toEqual([
      note,
      noteSchema,
      reply,
      photo,
      new Blob(schemaRoot.bytes),
    ]);
  });

  it("leaves out a blob that the root does not reach", async () => {
    const blobs = await listOf(note, [photo, reply, stray, ...noteSchema.blobs]);
    expect(blobs.map(({ blob }) => blob.link)).not.toContain(stray.link);
  });
});
