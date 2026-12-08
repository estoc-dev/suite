import { linkOf } from "@estoc/object";
import { describe, expect, it } from "vitest";
import type { BlobsBackend } from "../src/index.ts";

const utf8 = (text: string) => new TextEncoder().encode(text);
export const blobsOf = (...texts: string[]) => new Map(texts.map((text) => [linkOf(utf8(text)), utf8(text)]));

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

    it("leaves nothing of a put that fails partway", async () => {
      const backend = await openNew();
      const blobs = blobsOf("one", "two");
      const failure = new Error("cut short");
      await expect(backend.put(cutShort(blobs, failure))).rejects.toBe(failure);
      for (const link of blobs.keys()) expect(await backend.has(link)).toBe(false);
      expect(await backend.blobCount()).toBe(0);
    });
  });
}
