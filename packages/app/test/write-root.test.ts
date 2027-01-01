import {
  type DataObject,
  DecodedObject,
  emptyScope,
  encodeObject,
  ObjectValue,
  objectFormat,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import { describe, expect, it } from "vitest";
import { readRootLinks } from "../../query/test/links-read.ts";
import { annotatedSchema, appListing, clientOf, emptyQueryable, image, note, noteSchema } from "./fixtures.ts";

const app = appListing([], [], [], [], [noteSchema]);

describe("a page of a runtime whose app lists a schema for the roots of a page", () => {
  it("writes an object of the schema as a root, along with what it links to", async () => {
    const queryable = emptyQueryable();
    await clientOf(queryable, app).writeRoot(note);
    expect(await readRootLinks(queryable)).toEqual([note.link]);
    expect(await queryable.store.get(image.link)).toMatchObject({ bytes: image.bytes });
  });

  it("is refused an object of a schema that the app does not list, and nothing is written", async () => {
    const queryable = emptyQueryable();
    const object = encodeObject(annotatedSchema, { annotation: note });
    await expect(clientOf(queryable, app).writeRoot(object)).rejects.toThrow(
      `a page writes no root written to ${annotatedSchema.link}`,
    );
    expect(await readRootLinks(queryable)).toEqual([]);
  });

  it("is refused an object whose data the schema refuses, and nothing is written", async () => {
    const queryable = emptyQueryable();
    const blob = new DecodedObject(objectFormat.encode(new ObjectValue(noteSchema.link, { text: 1 })));
    const misfit = new TaggedObject(blob, await emptyScope.readExtended([noteSchema, schemaRoot]));
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: a caller outside TypeScript can send data that the schema refuses.
    await expect(clientOf(queryable, app).writeRoot(misfit as DataObject)).rejects.toThrow('["text"]: not a string');
    expect(await readRootLinks(queryable)).toEqual([]);
  });
});
