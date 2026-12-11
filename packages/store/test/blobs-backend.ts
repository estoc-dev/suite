import { type Link, linkOf } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { type BlobsBackend, firstBlobs } from "../src/index.ts";
import { runOn } from "../src/sqlite.ts";

export const utf8 = (text: string) => new TextEncoder().encode(text);
export const blobsOf = (...texts: string[]) => new Map(texts.map((text) => [linkOf(utf8(text)), utf8(text)]));

export const firstLinksIn = async (backend: BlobsBackend, blobCount?: number): Promise<Link<unknown>[]> =>
  runOn(backend.connection, firstBlobs(blobCount ?? (await backend.blobCount()))).map(
    ({ link }) => link as Link<unknown>,
  );

function cutShort<K, V>(entries: ReadonlyMap<K, V>, failure: Error): ReadonlyMap<K, V> {
  return new Proxy(entries, {
    get: (target, property) =>
      property === Symbol.iterator
        ? function* () {
            yield* target;
            throw failure;
          }
        : Reflect.get(target, property, target),
  });
}

export function describeBlobsBackend(name: string, openNew: () => Promise<BlobsBackend>): void {
  describe(name, () => {
    it("gives back the bytes put under a link, and nothing for a link it was not given", async () => {
      const backend = await openNew();
      const blobs = blobsOf("one", "two");
      await backend.put(blobs);
      for (const [link, bytes] of blobs) {
        expect(await backend.get(link)).toEqual(bytes);
        expect(await backend.has(link)).toBe(true);
      }
      const missingLink = linkOf(utf8("three"));
      expect(await backend.get(missingLink)).toBeUndefined();
      expect(await backend.has(missingLink)).toBe(false);
    });

    it("gives the first so many blobs put, each once and in the order they were first put", async () => {
      const backend = await openNew();
      const [a, b, c] = [linkOf(utf8("a")), linkOf(utf8("b")), linkOf(utf8("c"))];
      await backend.put(blobsOf("a", "b"));
      await backend.put(blobsOf("c", "a"));
      expect(await backend.blobCount()).toBe(3);
      expect(await firstLinksIn(backend, 2)).toEqual([a, b]);
      expect(await firstLinksIn(backend, 3)).toEqual([a, b, c]);
    });

    it("leaves nothing of a put that fails partway", async () => {
      const backend = await openNew();
      const blobs = blobsOf("one", "two");
      const failure = new Error("cut short");
      await expect(backend.put(cutShort(blobs, failure))).rejects.toBe(failure);
      for (const link of blobs.keys()) expect(await backend.has(link)).toBe(false);
      expect(await backend.blobCount()).toBe(0);
    });

    it("counts a blob put after a put that fails partway right after those put before", async () => {
      const backend = await openNew();
      await backend.put(blobsOf("zero"));
      const failure = new Error("cut short");
      await expect(backend.put(cutShort(blobsOf("one", "two"), failure))).rejects.toBe(failure);
      await backend.put(blobsOf("three"));
      expect(await firstLinksIn(backend)).toEqual([linkOf(utf8("zero")), linkOf(utf8("three"))]);
    });
  });
}
