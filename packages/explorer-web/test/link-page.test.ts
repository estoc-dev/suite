import { AbsentBlob, decodeBlob, type Link, type SchemaObject, schemaRoot } from "@estoc/object";
import { schema } from "@estoc/schema";
import { describe, expect, it, vi } from "vitest";
import { readLinkSetPage } from "../src/link-page.ts";
import type { LinkSet } from "../src/place.ts";
import type { PlaceSource } from "../src/place-reading.ts";
import { snapshotNameOf, sourceHolding, sourceOf, sourceWithLinks } from "./fixtures.ts";

const readLatestPage = async (source: PlaceSource, set: LinkSet, from?: number) =>
  readLinkSetPage(source, await source.snapshot(), set, from);

describe("a page of a set of links", async () => {
  const targetBlob = decodeBlob(Uint8Array.of(1));
  const target = targetBlob.link;
  const noteSchemaObject = schema("Note", {});
  const noteSchema = noteSchemaObject.link;
  const heldBlobs = Array.from({ length: 120 }, (_, at) => decodeBlob(Uint8Array.of(2, at)));
  const held = heldBlobs.map(({ link }) => link);
  const source = sourceWithLinks(
    await sourceHolding(sourceOf(), targetBlob, noteSchemaObject, schemaRoot, ...heldBlobs),
    {
      objects: [[target, noteSchema], ...held.map((object) => [noteSchema, object] as const)],
      links: [[noteSchema, target], ...held.slice(0, 30).map((source) => [target, source] as const)],
    },
  );

  it("holds the first of the objects written to a schema, and where the next page begins", async () => {
    expect(await readLatestPage(source, { objectsOf: noteSchema })).toEqual({
      links: held.slice(0, 50),
      start: 0,
      linkCount: 120,
      snapshot: snapshotNameOf(121),
      next: 50,
    });
  });

  it("holds the links from where it is read, and where the pages before and after it begin", async () => {
    expect(await readLatestPage(source, { objectsOf: noteSchema }, 70)).toEqual({
      links: held.slice(70),
      start: 70,
      linkCount: 120,
      snapshot: snapshotNameOf(121),
      previous: 20,
    });
    expect(await readLatestPage(source, { objectsOf: noteSchema }, 30)).toMatchObject({ previous: 0, next: 80 });
  });

  it("holds what links to a blob, read as one page of the runtime", async () => {
    const snapshot = await source.snapshot();
    const sourcesOf = vi.spyOn(snapshot, "sourcesOf");
    expect(await readLinkSetPage(source, snapshot, { sourcesOf: target }, undefined)).toEqual({
      links: held.slice(0, 30),
      start: 0,
      linkCount: 30,
      snapshot: snapshotNameOf(121),
    });
    expect(sourcesOf.mock.calls).toEqual([[targetBlob, 0, 50]]);
  });

  it("holds the schemas held, read as one page of the runtime", async () => {
    const schemaHeld = decodeBlob(Uint8Array.of(4)).link;
    const withSchema = sourceWithLinks(sourceOf(), { objects: [[schemaRoot.link, schemaHeld]] });
    const snapshot = await withSchema.snapshot();
    const schemas = vi.spyOn(snapshot, "schemas");
    expect(await readLinkSetPage(withSchema, snapshot, { schemas: "all" }, undefined)).toEqual({
      links: [schemaHeld],
      start: 0,
      linkCount: 1,
      snapshot: snapshotNameOf(1),
    });
    expect(schemas.mock.calls).toEqual([[0, 50]]);
  });

  it("holds, read of the snapshot that is named, the links of the set as it was then", async () => {
    const snapshot = source.snapshotNamed(snapshotNameOf(81));
    expect(await readLinkSetPage(source, snapshot, { objectsOf: noteSchema }, 50)).toEqual({
      links: held.slice(50, 80),
      start: 50,
      linkCount: 80,
      snapshot: snapshotNameOf(81),
      previous: 0,
    });
  });

  it("is not read for the objects of a schema, or for what links to a blob, that the source does not hold", async () => {
    const absent = decodeBlob(Uint8Array.of(3)).link;
    const absentSchema = schema("Absent", {}).link;
    await expect(readLatestPage(source, { sourcesOf: absent })).rejects.toThrow(new AbsentBlob(absent));
    await expect(readLatestPage(source, { objectsOf: absentSchema })).rejects.toThrow(new AbsentBlob(absentSchema));
  });

  it("is not read for the objects of a blob that is no object", async () => {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: an address names any link as a schema, and this one is of a blob that is none.
    const objectsOf = target as Link<SchemaObject>;
    await expect(readLatestPage(source, { objectsOf })).rejects.toThrow(
      `${target} is not a schema, as it is not an object`,
    );
  });

  it("holds no link where the set has none", async () => {
    expect(await readLatestPage(source, { sourcesOf: held[0] ?? target })).toEqual({
      links: [],
      start: 0,
      linkCount: 0,
      snapshot: snapshotNameOf(121),
    });
  });
});
