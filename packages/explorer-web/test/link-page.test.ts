import { Blob, schemaRoot } from "@estoc/object";
import { schema } from "@estoc/schema";
import { describe, expect, it, vi } from "vitest";
import { readLinkSetPage } from "../src/link-page.ts";
import { sourceOf, sourceWithLinks } from "./fixtures.ts";

describe("a page of a set of links", () => {
  const target = new Blob(Uint8Array.of(1)).link;
  const noteSchema = schema("Note", {}).link;
  const held = Array.from({ length: 120 }, (_, at) => new Blob(Uint8Array.of(2, at)).link);
  const source = sourceWithLinks(sourceOf(), {
    objects: [[target, noteSchema], ...held.map((object) => [noteSchema, object] as const)],
    links: [[noteSchema, target], ...held.slice(0, 30).map((source) => [target, source] as const)],
  });

  it("holds the first of the objects written to a schema, and where the next page begins", async () => {
    expect(await readLinkSetPage(source, { objectsOf: noteSchema }, undefined)).toEqual({
      links: held.slice(0, 50),
      start: 0,
      linkCount: 120,
      revision: 121,
      next: 50,
    });
  });

  it("holds the links from where it is read, and where the pages before and after it begin", async () => {
    expect(await readLinkSetPage(source, { objectsOf: noteSchema }, 70)).toEqual({
      links: held.slice(70),
      start: 70,
      linkCount: 120,
      revision: 121,
      previous: 20,
    });
    expect(await readLinkSetPage(source, { objectsOf: noteSchema }, 30)).toMatchObject({ previous: 0, next: 80 });
  });

  it("holds what links to a blob, read as one page of the runtime", async () => {
    const sourcesOf = vi.spyOn(source, "sourcesOf");
    expect(await readLinkSetPage(source, { sourcesOf: target }, undefined)).toEqual({
      links: held.slice(0, 30),
      start: 0,
      linkCount: 30,
      revision: 31,
    });
    expect(sourcesOf.mock.calls).toEqual([[target, 0, 50, undefined]]);
  });

  it("holds the schemas held, read as one page of the runtime", async () => {
    const schemaHeld = new Blob(Uint8Array.of(4)).link;
    const withSchema = sourceWithLinks(sourceOf(), { objects: [[schemaRoot.link, schemaHeld]] });
    const schemas = vi.spyOn(withSchema, "schemas");
    expect(await readLinkSetPage(withSchema, { schemas: "all" }, undefined)).toEqual({
      links: [schemaHeld],
      start: 0,
      linkCount: 1,
      revision: 1,
    });
    expect(schemas.mock.calls).toEqual([[0, 50, undefined]]);
  });

  it("holds, read at a revision, the links of the set as it was at that revision", async () => {
    expect(await readLinkSetPage(source, { objectsOf: noteSchema }, 50, 81)).toEqual({
      links: held.slice(50, 80),
      start: 50,
      linkCount: 80,
      revision: 81,
      previous: 0,
    });
  });

  it("holds no link where the set has none", async () => {
    expect(await readLinkSetPage(source, { sourcesOf: held[0] ?? target }, undefined)).toEqual({
      links: [],
      start: 0,
      linkCount: 0,
      revision: 31,
    });
  });
});
