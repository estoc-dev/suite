import { encodeObject, type Link, LinkValue, linkOf, rootSchema } from "@estoc/object";
import { type DataOf, link, optional, schema, string } from "@estoc/schema";
import { type Batch, BlobsBackend, RefusedBatch, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { CollectionQueryable } from "../src/index.ts";
import { heldLinksIn } from "./objects.ts";

const anything = schema("Anything", { text: optional(string()), image: optional(link()), inner: optional(link()) });
const utf8 = (text: string) => new TextEncoder().encode(text);
const object = (data: DataOf<typeof anything>) => encodeObject(anything, data);

const batchOf = (
  objects: readonly { readonly link: Link<unknown>; readonly bytes: Uint8Array }[],
  blobs: Iterable<Uint8Array> = [],
): Batch => ({ roots: objects.map(({ link }) => link), blobs: [...objects.map(({ bytes }) => bytes), ...blobs] });

const newQueryable = () => new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())));

describe("a queryable of a store", () => {
  it("lists each blob after the blobs it links to, and where it was when the blob is written again", async () => {
    const queryable = newQueryable();
    const { store } = queryable;
    const image = utf8("an image");
    const inner = object({ image: new LinkValue(linkOf(image)) });
    const outer = object({ inner: new LinkValue(inner.link) });
    await store.commit(batchOf([inner], [image, ...anything.blobs]));
    await store.commit(batchOf([outer, inner], [image]));
    expect(await heldLinksIn(queryable)).toEqual([
      rootSchema.link,
      anything.link,
      linkOf(image),
      inner.link,
      outer.link,
    ]);
  });

  it("lists the blobs its store holds, each once", async () => {
    const queryable = newQueryable();
    const { store } = queryable;
    expect(await heldLinksIn(queryable)).toEqual([]);
    const image = utf8("an image");
    const inner = object({ image: new LinkValue(linkOf(image)) });
    const outer = object({ inner: new LinkValue(inner.link) });
    await store.commit(batchOf([outer], [inner.bytes, image, ...anything.blobs]));
    await store.commit(batchOf([outer], [inner.bytes, image]));
    expect(await heldLinksIn(queryable)).toEqual([
      rootSchema.link,
      anything.link,
      linkOf(image),
      inner.link,
      outer.link,
    ]);
  });

  it("lists among the blobs none that a write dropped or refused", async () => {
    const queryable = newQueryable();
    const { store } = queryable;
    const stray = utf8("led to by nothing written");
    const note = object({ text: "hello" });
    await store.commit(batchOf([note], [stray, ...anything.blobs]));
    const incomplete = object({ image: new LinkValue(linkOf(utf8("held nowhere"))) });
    await expect(store.commit(batchOf([incomplete], [stray]))).rejects.toThrow(RefusedBatch);
    expect(await heldLinksIn(queryable)).toEqual([rootSchema.link, anything.link, note.link]);
  });
});
