import { createHash } from "node:crypto";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  AbsentBlob,
  type Blob,
  blobAt,
  computeLink,
  decodeBlob,
  ExtendedScope,
  type Link,
  readBlob,
  type Scope,
} from "../src/index.ts";

const noBlobs: Scope = { get: async () => undefined };

const blob = decodeBlob(new TextEncoder().encode("a blob"));
const other = decodeBlob(new TextEncoder().encode("another"));

describe("a blob", () => {
  it("is linked by the SHA-256 of its bytes, which is the link computed of bytes in no blob", () => {
    const link = `sha256:${createHash("sha256").update(blob.bytes).digest("hex")}`;
    expect(blob.link).toBe(link);
    expect(computeLink(blob.bytes)).toBe(link);
  });

  it("is, to the compiler, neither an array alone, nor a link written beside one, nor a value typed `Blob` spread with another link", () => {
    expectTypeOf<Uint8Array>().not.toExtend<Blob>();
    expectTypeOf<{ readonly bytes: Uint8Array; readonly link: Link<unknown> }>().not.toExtend<Blob>();
    const spread = { ...blob, link: other.link };
    expectTypeOf<typeof spread>().not.toExtend<Blob>();
  });
});

describe("the blob at a link", () => {
  const scope: Scope = { get: async (link) => (link === blob.link || link === other.link ? blob : undefined) };

  it("is the one that the scope gives, or none", async () => {
    expect(await blobAt(scope, blob.link)).toBe(blob);
    expect(await blobAt(noBlobs, blob.link)).toBeUndefined();
    expect(await readBlob(scope, blob.link)).toBe(blob);
    await expect(readBlob(noBlobs, blob.link)).rejects.toThrow(AbsentBlob);
  });

  it("is refused where the link does not name it", async () => {
    await expect(blobAt(scope, other.link)).rejects.toThrow(`the blob given for ${other.link} is another blob`);
    await expect(readBlob(scope, other.link)).rejects.toThrow(`the blob given for ${other.link} is another blob`);
  });
});

describe("a scope extended with blobs", () => {
  const sameBytes = decodeBlob(blob.bytes);

  it("gives each of the blobs for its link, and does not ask the scope for it", async () => {
    const scope = new ExtendedScope(new ExtendedScope(noBlobs, [sameBytes]), [blob]);
    expect(await scope.get(blob.link)).toBe(blob);
  });

  it("gives what the scope gives for a link of none of the blobs, and none where the scope gives none", async () => {
    const scope = new ExtendedScope(new ExtendedScope(noBlobs, [other]), [blob]);
    expect(await scope.get(other.link)).toBe(other);
    expect(await new ExtendedScope(noBlobs, [blob]).get(other.link)).toBeUndefined();
  });

  it("is refused a blob that the scope gives for a link that does not name it", async () => {
    const scope = new ExtendedScope({ get: async () => blob }, []);
    await expect(scope.get(other.link)).rejects.toThrow(`the blob given for ${other.link} is another blob`);
  });
});
