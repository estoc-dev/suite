import { type Blob, decodeBlob, type Link } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { type BlobsBackend, blobsAtRevision, rootsAtRevision } from "../src/index.ts";
import { readLink, runOn } from "../src/sqlite.ts";

export const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));
export const blobsOf = (...texts: string[]): Blob[] => texts.map(utf8);

export const sortedLinksOf = (blobs: readonly Blob[]) => blobs.map(({ link }) => link).sort();

export async function sortedLinksIn(backend: BlobsBackend, revision?: number): Promise<Link<unknown>[]> {
  const blobs = blobsAtRevision(revision ?? (await backend.revision()));
  return runOn(backend.connection, blobs)
    .map(({ link }) => readLink(link))
    .sort();
}

export async function sortedRootsIn(backend: BlobsBackend, revision?: number): Promise<Link<unknown>[]> {
  const roots = rootsAtRevision(revision ?? (await backend.revision()));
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
      await backend.put(blobs);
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
        new Map(runOn(backend.connection, blobsAtRevision(revision)).map(({ link, revision }) => [link, revision]));
      const [a, b, c, d] = [utf8("a").link, utf8("b").link, utf8("c").link, utf8("d").link];
      const earlier = await backend.put(blobsOf("a", "b"));
      const later = await backend.put(blobsOf("d", "a", "c"));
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

    it("is at revision 0 with no blob, at the next once a put adds blobs, however many, and at the same once it adds none", async () => {
      const backend = await openNew();
      expect(await backend.revision()).toBe(0);
      expect(await backend.put([])).toBe(0);
      expect(await backend.put(blobsOf("a", "b", "c"))).toBe(1);
      expect(await backend.put(blobsOf("b", "a"))).toBe(1);
      expect(await backend.put(blobsOf("a", "d"))).toBe(2);
      expect(await backend.revision()).toBe(2);
    });

    it("gives at a revision the roots put up to it, each under the revision of the put that first gave it", async () => {
      const backend = await openNew();
      const [a, b] = [utf8("a").link, utf8("b").link];
      const earlier = await backend.put(blobsOf("a", "b"), [a]);
      const later = await backend.put(blobsOf("c"), [a, b]);
      expect(later).toBe(earlier + 1);
      expect(await sortedRootsIn(backend, 0)).toEqual([]);
      expect(await sortedRootsIn(backend, earlier)).toEqual([a]);
      expect(await sortedRootsIn(backend, later)).toEqual([a, b].sort());
      expect(await backend.hasAtRevision(earlier, utf8("c").link)).toBe(false);
      expect(await backend.hasAtRevision(later, utf8("c").link)).toBe(true);
    });

    it("is at the next revision once a put adds a root and no blob, and at the same once it adds neither", async () => {
      const backend = await openNew();
      const a = utf8("a").link;
      expect(await backend.put(blobsOf("a"))).toBe(1);
      expect(await backend.put([], [a])).toBe(2);
      expect(await backend.put(blobsOf("a"), [a])).toBe(2);
      expect(await sortedRootsIn(backend, 1)).toEqual([]);
    });

    it("leaves nothing of a put that fails partway", async () => {
      const backend = await openNew();
      const blobs = blobsOf("one", "two");
      const failure = new Error("cut short");
      await expect(backend.put(cutShort(blobs, failure))).rejects.toBe(failure);
      const links = blobs.map(({ link }) => link);
      await expect(backend.put(blobs, cutShort(links, failure))).rejects.toBe(failure);
      for (const link of links) expect(await backend.has(link)).toBe(false);
      expect(await sortedRootsIn(backend)).toEqual([]);
      expect(await backend.revision()).toBe(0);
    });

    it("gives a blob put after a put that fails partway the revision next to that of those put before", async () => {
      const backend = await openNew();
      await backend.put(blobsOf("zero"));
      const failure = new Error("cut short");
      await expect(backend.put(cutShort(blobsOf("one", "two"), failure))).rejects.toBe(failure);
      expect(await backend.put(blobsOf("three"))).toBe(2);
      expect(await sortedLinksIn(backend)).toEqual(sortedLinksOf(blobsOf("zero", "three")));
    });
  });
}
