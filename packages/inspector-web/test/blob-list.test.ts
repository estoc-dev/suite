import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { type Blob, Closure, type DataObject, encodeObject, PlainBlob, Reference, schemaRoot } from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { listBlobs } from "../src/blob-list.ts";

const noteSchema = schema("Note", { text: string(), replies: array(link()) });
const photo = new PlainBlob(new TextEncoder().encode("a photo"));
const reply = encodeObject(noteSchema, { text: "a reply", replies: [Reference.fromBlob(photo)] });
const note = encodeObject(noteSchema, { text: "a note", replies: [Reference.fromBlob(reply)] });
const stray = new PlainBlob(new TextEncoder().encode("a stray blob"));

const listOf = async (root: DataObject, blobs: Iterable<Blob>) => {
  const bundle = decodeBundle(encodeBundle(root.link, [root, ...blobs]));
  return listBlobs(new Closure(bundle.root, bundle.blobs));
};

describe("the blob list of a closure", () => {
  it("has the root, then the blobs as links from it reach them", async () => {
    const blobs = await listOf(note, [photo, reply, noteSchema, schemaRoot]);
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
    const blobs = await listOf(note, [photo, reply, noteSchema, schemaRoot]);
    expect(blobs.map(({ inspection }) => inspection)).toEqual([
      note,
      noteSchema,
      reply,
      photo,
      new PlainBlob(schemaRoot.bytes),
    ]);
  });

  it("leaves out a blob that the root does not reach", async () => {
    const blobs = await listOf(note, [photo, reply, stray, noteSchema, schemaRoot]);
    expect(blobs.map(({ blob }) => blob.link)).not.toContain(stray.link);
  });
});
