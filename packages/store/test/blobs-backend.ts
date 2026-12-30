import { computeCollectionName } from "@estoc/collection";
import { type Blob, Closure, decodeBlob, encodeObject, type Link, type TaggedObject } from "@estoc/object";
import { link, schema } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import type { BlobsBackend } from "../src/index.ts";
import { readLink, runOn } from "../src/sqlite.ts";

export const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));

export const linksOf = (blobs: readonly Blob[]) => blobs.map(({ link }) => link);
export const sortedLinksOf = (blobs: readonly Blob[]) => linksOf(blobs).sort();

const pointerSchema = schema("Pointer", { to: link() });
const pointer = (to: Blob) => encodeObject(pointerSchema, { to });
const inner = pointer(utf8("plain"));
const outer = pointer(inner);

export const pointersTo = (...texts: string[]) => texts.map((text) => pointer(utf8(text)));

export async function readBlobsOf(roots: readonly TaggedObject[]): Promise<Blob[]> {
  const closures = await Promise.all(roots.map((root) => Closure.readFrom(root)));
  return [...new Map(closures.flatMap(({ blobs }) => [...blobs])).values()];
}

export const sortedClosureLinksOf = async (roots: readonly TaggedObject[]) => sortedLinksOf(await readBlobsOf(roots));

async function putAndReadRevision(
  backend: BlobsBackend,
  roots: Iterable<Link<unknown>>,
  blobs: Iterable<Blob>,
): Promise<number> {
  await backend.put(roots, blobs, 0);
  return backend.revision();
}

export const putRoots = async (backend: BlobsBackend, roots: readonly TaggedObject[]) =>
  putAndReadRevision(backend, linksOf(roots), await readBlobsOf(roots));

export const nameOfRoots = (roots: readonly TaggedObject[]) => computeCollectionName(linksOf(roots));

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
      const roots = pointersTo("one", "two");
      await putRoots(backend, roots);
      for (const blob of await readBlobsOf(roots)) {
        expect((await backend.get(blob.link))?.bytes).toEqual(blob.bytes);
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
      const [putEarlier, putLater] = [pointersTo("a", "b"), pointersTo("d", "a", "c")];
      const earlier = await putRoots(backend, putEarlier);
      const later = await putRoots(backend, putLater);
      const linksPutEarlier = await sortedClosureLinksOf(putEarlier);
      const linksPut = await sortedClosureLinksOf([...putEarlier, ...putLater]);
      expect(await sortedLinksIn(backend, 0)).toEqual([]);
      expect(await sortedLinksIn(backend, earlier)).toEqual(linksPutEarlier);
      expect(await sortedLinksIn(backend, later)).toEqual(linksPut);
      expect(revisionsAt(later)).toEqual(
        new Map(linksPut.map((link) => [link, linksPutEarlier.includes(link) ? earlier : later])),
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
      expect(await putAndReadRevision(backend, [], [])).toBe(0);
      expect(await putRoots(backend, pointersTo("a", "b", "c"))).toBe(1);
      expect(await putRoots(backend, pointersTo("b", "a"))).toBe(1);
      expect(await putRoots(backend, pointersTo("a", "d"))).toBe(2);
      expect(await backend.revision()).toBe(2);
    });

    it("gives at a revision the roots put up to it, and not the other blobs of their closures put with them", async () => {
      const backend = await openNew();
      const { blobs } = await Closure.readFrom(outer);
      const earlier = await putAndReadRevision(backend, [outer.link], blobs.values());
      expect(await sortedRootsIn(backend, 0)).toEqual([]);
      expect(await sortedRootsIn(backend, earlier)).toEqual([outer.link]);
      expect(await sortedLinksIn(backend, earlier)).toEqual([...blobs.keys()].sort());
    });

    it("is at the next revision once a put makes a root of a blob it holds, which stays under the revision it was put at", async () => {
      const backend = await openNew();
      const { blobs } = await Closure.readFrom(outer);
      const earlier = await putAndReadRevision(backend, [outer.link], blobs.values());
      const later = await putAndReadRevision(backend, [inner.link], []);
      expect(later).toBe(earlier + 1);
      expect(await putAndReadRevision(backend, [inner.link], [])).toBe(later);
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

    it("gives at each revision the name of the roots put up to it", async () => {
      const backend = await openNew();
      await putRoots(backend, pointersTo("a"));
      await putRoots(backend, pointersTo("c", "a", "b"));
      expect(await backend.readNameAtRevision(0)).toBe(nameOfRoots([]));
      expect(await backend.readNameAtRevision(1)).toBe(nameOfRoots(pointersTo("a")));
      expect(await backend.readNameAtRevision(2)).toBe(nameOfRoots(pointersTo("a", "b", "c")));
    });

    it("leaves nothing of a put that fails partway", async () => {
      const backend = await openNew();
      const roots = pointersTo("one", "two");
      const blobs = await readBlobsOf(roots);
      const failure = new Error("cut short");
      await expect(backend.put(linksOf(roots), cutShort(blobs, failure), 0)).rejects.toBe(failure);
      for (const { link } of blobs) expect(await backend.has(link)).toBe(false);
      expect(await backend.revision()).toBe(0);
      expect(await sortedRootsIn(backend)).toEqual([]);
    });

    it("gives a blob put after a put that fails partway the revision next to that of those put before", async () => {
      const backend = await openNew();
      await putRoots(backend, pointersTo("zero"));
      const failure = new Error("cut short");
      const cut = pointersTo("one", "two");
      await expect(backend.put(cutShort(linksOf(cut), failure), await readBlobsOf(cut), 0)).rejects.toBe(failure);
      expect(await putRoots(backend, pointersTo("three"))).toBe(2);
      expect(await sortedLinksIn(backend)).toEqual(await sortedClosureLinksOf(pointersTo("zero", "three")));
      expect(await sortedRootsIn(backend)).toEqual(sortedLinksOf(pointersTo("zero", "three")));
      expect(await backend.readNameAtRevision(2)).toBe(nameOfRoots(pointersTo("zero", "three")));
    });
  });
}
