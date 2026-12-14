import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { Bytes, encodeObject, LinkValue, schemaRoot, type TypedObject } from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { blobListOf } from "../src/blob-list.ts";

const noteSchema = schema("Note", { text: string(), replies: array(link()) });
const photo = new Bytes(new TextEncoder().encode("a photo"));
const reply = encodeObject(noteSchema, { text: "a reply", replies: [new LinkValue(photo.link)] });
const note = encodeObject(noteSchema, { text: "a note", replies: [new LinkValue(reply.link)] });
const stray = new Bytes(new TextEncoder().encode("a stray blob"));

const listOf = (root: TypedObject, blobs: Iterable<Bytes<unknown>>) =>
  blobListOf(decodeBundle(encodeBundle(root.link, [root, ...blobs])));

describe("the blob list of a bundle", () => {
  it("has the root, then the blobs as the bundle carries them", async () => {
    const blobs = await listOf(note, [photo, reply]);
    expect(blobs.map(({ inspection }) => inspection.link)).toEqual([note.link, photo.link, reply.link]);
    expect(blobs.map(({ blob }) => blob.link)).toEqual([note.link, photo.link, reply.link]);
    expect(blobs.map(({ isRoot }) => isRoot)).toEqual([true, false, false]);
  });

  it("has what each blob reads as through the bundle", async () => {
    const blobs = await listOf(note, [photo, ...noteSchema.blobs]);
    expect(blobs.map(({ inspection }) => inspection.kind)).toEqual(["object", "bytes", "object", "bytes"]);
    expect(blobs.map(({ inspection }) => inspection.kind === "object" && inspection.schema.kind)).toEqual([
      "schema",
      false,
      "root",
      false,
    ]);
  });

  it("reaches from the root the blobs that links in data and the schemas named lead to", async () => {
    const blobs = await listOf(note, [reply, photo, ...noteSchema.blobs]);
    expect(blobs.map(({ inspection }) => inspection.link)).toEqual([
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

  it("reaches from an object that links to one blob more times than a call takes arguments", async () => {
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
