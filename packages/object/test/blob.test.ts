import { createHash } from "node:crypto";
import { describe, expect, expectTypeOf, it } from "vitest";
import { AbsentBlob, Blob, blobAt, GivenBlobs, joinedReader, type Link, type Reader, readBlob } from "../src/index.ts";

const blob = new Blob(new TextEncoder().encode("a blob"));
const other = new Blob(new TextEncoder().encode("another"));

describe("a blob", () => {
  it("is linked by the SHA-256 of its bytes", () => {
    expect(blob.link).toBe(`sha256:${createHash("sha256").update(blob.bytes).digest("hex")}`);
  });

  it("is, to the compiler, neither an array alone, nor a link written beside one, nor a value typed `Blob` spread with another link", () => {
    expectTypeOf<Uint8Array>().not.toExtend<Blob>();
    expectTypeOf<{ readonly bytes: Uint8Array; readonly link: Link<unknown> }>().not.toExtend<Blob>();
    const spread = { ...blob, link: other.link };
    expectTypeOf<typeof spread>().not.toExtend<Blob>();
  });
});

describe("the blob at a link", () => {
  const reader: Reader = { get: async (link) => (link === blob.link || link === other.link ? blob : undefined) };

  it("is the one that the reader gives, or none", async () => {
    expect(await blobAt(reader, blob.link)).toBe(blob);
    expect(await blobAt(new GivenBlobs(), blob.link)).toBeUndefined();
    expect(await readBlob(reader, blob.link)).toBe(blob);
    await expect(readBlob(new GivenBlobs(), blob.link)).rejects.toThrow(AbsentBlob);
  });

  it("is refused where the link does not name it", async () => {
    await expect(blobAt(reader, other.link)).rejects.toThrow(`the blob given for ${other.link} is another blob`);
    await expect(readBlob(reader, other.link)).rejects.toThrow(`the blob given for ${other.link} is another blob`);
  });
});

describe("a reader of given blobs", () => {
  it("gives each of them for its link, and none for another", async () => {
    const reader = new GivenBlobs([blob]);
    expect(await reader.get(blob.link)).toBe(blob);
    expect(await reader.get(other.link)).toBeUndefined();
  });
});

describe("a reader joined of several", () => {
  const sameBytes = new Blob(blob.bytes);

  it("gives the blob of the first of them that gives one", async () => {
    const reader = joinedReader(new GivenBlobs([other]), new GivenBlobs([blob]), new GivenBlobs([sameBytes]));
    expect(await reader.get(blob.link)).toBe(blob);
    expect(await reader.get(other.link)).toBe(other);
  });

  it("gives none where none of them does", async () => {
    expect(await joinedReader(new GivenBlobs([other]), new GivenBlobs()).get(blob.link)).toBeUndefined();
    expect(await joinedReader().get(blob.link)).toBeUndefined();
  });
});
