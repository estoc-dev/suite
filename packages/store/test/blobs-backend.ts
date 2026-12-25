import { type Blob, Closure, decodeBlob, encodeObject, type Link, Reference } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import type { BlobsBackend } from "../src/index.ts";
import { readLink, runOn } from "../src/sqlite.ts";

export const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));
export const blobsOf = (...texts: string[]): Blob[] => texts.map(utf8);

export const linksOf = (blobs: readonly Blob[]) => blobs.map(({ link }) => link);
export const sortedLinksOf = (blobs: readonly Blob[]) => linksOf(blobs).sort();

const pointerSchema = schema("Pointer", { to: link() });
const pointer = (to: Blob) => encodeObject(pointerSchema, { to: Reference.fromBlob(to) });
const inner = pointer(utf8("plain"));
const outer = pointer(inner);

export const putRoots = (backend: BlobsBackend, roots: readonly Blob[]) => backend.put(linksOf(roots), roots);

export async function sortedLinksIn(backend: BlobsBackend, revision?: number): Promise<Link<unknown>[]> {
  const blobs = backend.blobsAtRevision(revision ?? (await backend.revision()));
  return runOn(backend.connection, blobs)
    .map(({ link }) => readLink(link))
    .sort();
}

export async function sortedRootsIn(backend: BlobsBackend, revision?: number): Promise<Link<unknown>[]> {
  const roots = backend.rootsAtRevision(revision ?? (await backend.revision()));
  return runOn(backend.connection, roots)
    .map(({ link }) => readLink(link))
    .sort();
}

function* cutShort<T>(items: Iterable<T>, failure: Error): Iterable<T> {
  yield* items;
  throw failure;
}

export function describeBlobsBackend(name: string, openNew: () => Promise<BlobsBackend>): void {
  describe(name, () => {
    it("gives back the bytes put under a link, and nothing for a link it was not given", async () => {
      const backend = await openNew();
      const blobs = blobsOf("one", "two");
      await putRoots(backend, blobs);
      for (const blob of blobs) {
        expect(await backend.get(blob.link)).toEqual(blob);
        expect(await backend.has(blob.link)).toBe(true);
      }
      const missingLink = utf8("three").link;
      expect(await backend.get(missingLink)).toBeUndefined();
      expect(await backend.has(missingLink)).toBe(false);
    });

    it("gives at a revision the blobs put up to it, each once and under the revision it was first put at", async () => {
      const backend = await openNew();
      const revisionsAt = (revision: number) =>
        new Map(
          runOn(backend.connection, backend.blobsAtRevision(revision)).map(({ link, revision }) => [link, revision]),
        );
      const [a, b, c, d] = [utf8("a").link, utf8("b").link, utf8("c").link, utf8("d").link];
      const earlier = await putRoots(backend, blobsOf("a", "b"));
      const later = await putRoots(backend, blobsOf("d", "a", "c"));
      expect(await sortedLinksIn(backend, 0)).toEqual([]);
      expect(await sortedLinksIn(backend, earlier)).toEqual([a, b].sort());
      expect(await sortedLinksIn(backend, later)).toEqual([a, b, c, d].sort());
      expect(revisionsAt(later)).toEqual(
        new Map([
          [a, earlier],
          [b, earlier],
          [c, later],
          [d, later],
        ]),
      );
      for (const link of [a, b]) expect(await backend.hasAtRevision(earlier, link)).toBe(true);
      for (const link of [c, d]) {
        expect(await backend.hasAtRevision(earlier, link)).toBe(false);
        expect(await backend.hasAtRevision(later, link)).toBe(true);
      }
    });

    it("is at revision 0 with no root, at the next once a put adds roots, however many, and at the same once it adds none", async () => {
      const backend = await openNew();
      expect(await backend.revision()).toBe(0);
      expect(await backend.put([], [])).toBe(0);
      expect(await putRoots(backend, blobsOf("a", "b", "c"))).toBe(1);
      expect(await putRoots(backend, blobsOf("b", "a"))).toBe(1);
      expect(await putRoots(backend, blobsOf("a", "d"))).toBe(2);
      expect(await backend.revision()).toBe(2);
    });

    it("gives at a revision the roots put up to it, and not the other blobs of their closures put with them", async () => {
      const backend = await openNew();
      const { blobs } = await Closure.readFrom(outer);
      const earlier = await backend.put([outer.link], blobs.values());
      expect(await sortedRootsIn(backend, 0)).toEqual([]);
      expect(await sortedRootsIn(backend, earlier)).toEqual([outer.link]);
      expect(await sortedLinksIn(backend, earlier)).toEqual([...blobs.keys()].sort());
    });

    it("is at the next revision once a put makes a root of a blob it holds, which stays under the revision it was put at", async () => {
      const backend = await openNew();
      const { blobs } = await Closure.readFrom(outer);
      const earlier = await backend.put([outer.link], blobs.values());
      const later = await backend.put([inner.link], []);
      expect(later).toBe(earlier + 1);
      expect(await backend.put([inner.link], [])).toBe(later);
      expect(await sortedRootsIn(backend, earlier)).toEqual([outer.link]);
      expect(await sortedRootsIn(backend, later)).toEqual(sortedLinksOf([outer, inner]));
      expect(await backend.hasAtRevision(earlier, inner.link)).toBe(true);
      const revisionsOfRoots = new Map(
        runOn(backend.connection, backend.rootsAtRevision(later)).map(({ link, revision }) => [link, revision]),
      );
      expect(revisionsOfRoots).toEqual(
        new Map([
          [outer.link, earlier],
          [inner.link, later],
        ]),
      );
    });

    it("leaves nothing of a put that fails partway", async () => {
      const backend = await openNew();
      const blobs = blobsOf("one", "two");
      const failure = new Error("cut short");
      await expect(backend.put(linksOf(blobs), cutShort(blobs, failure))).rejects.toBe(failure);
      for (const { link } of blobs) expect(await backend.has(link)).toBe(false);
      expect(await backend.revision()).toBe(0);
      expect(await sortedRootsIn(backend)).toEqual([]);
    });

    it("gives a blob put after a put that fails partway the revision next to that of those put before", async () => {
      const backend = await openNew();
      await putRoots(backend, blobsOf("zero"));
      const failure = new Error("cut short");
      const cut = blobsOf("one", "two");
      await expect(backend.put(cutShort(linksOf(cut), failure), cut)).rejects.toBe(failure);
      expect(await putRoots(backend, blobsOf("three"))).toBe(2);
      expect(await sortedLinksIn(backend)).toEqual(sortedLinksOf(blobsOf("zero", "three")));
      expect(await sortedRootsIn(backend)).toEqual(sortedLinksOf(blobsOf("zero", "three")));
    });
  });
}
