import { type Blob, type Link, PlainBlob } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { BatchingScope } from "../src/batching-scope.ts";

const blobOf = (text: string) => new PlainBlob(new TextEncoder().encode(text));

function scopeNotingBatches(heldBlobs: readonly Blob[]): { scope: BatchingScope; batches: Link<unknown>[][] } {
  const batches: Link<unknown>[][] = [];
  const scope = new BatchingScope(async (links) => {
    batches.push([...links]);
    return heldBlobs.filter(({ link }) => links.has(link));
  });
  return { scope, batches };
}

describe("a batching scope", () => {
  const one = blobOf("one");
  const other = blobOf("other");
  const next = blobOf("next");

  it("reads the gets that are made together as one batch", async () => {
    const { scope, batches } = scopeNotingBatches([one, other]);
    expect(await Promise.all([scope.get(one.link), scope.get(other.link)])).toEqual([one, other]);
    expect(batches).toEqual([[one.link, other.link]]);
  });

  it("asks once for a link that several gets of a batch ask for", async () => {
    const { scope, batches } = scopeNotingBatches([one]);
    expect(await Promise.all([scope.get(one.link), scope.get(one.link)])).toEqual([one, one]);
    expect(batches).toEqual([[one.link]]);
  });

  it("gives none for a link whose blob the batch leaves out, and the other blobs of the batch", async () => {
    const { scope } = scopeNotingBatches([one]);
    expect(await Promise.all([scope.get(other.link), scope.get(one.link)])).toEqual([undefined, one]);
  });

  it("reads as one batch the gets that those waiting on one batch make next", async () => {
    const { scope, batches } = scopeNotingBatches([one, other, next]);
    await Promise.all([one, other].map(async ({ link }) => [await scope.get(link), await scope.get(next.link)]));
    expect(batches).toEqual([[one.link, other.link], [next.link]]);
  });

  it("reads a get that is made after a batch was read as another batch", async () => {
    const { scope, batches } = scopeNotingBatches([one, other]);
    await scope.get(one.link);
    await scope.get(other.link);
    expect(batches).toEqual([[one.link], [other.link]]);
  });

  it("fails every get of a batch that is not read", async () => {
    const scope = new BatchingScope(async () => {
      throw new Error("the batch was not read");
    });
    const gets = await Promise.allSettled([scope.get(one.link), scope.get(other.link)]);
    expect(gets.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
  });
});
