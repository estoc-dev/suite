import { createHash } from "node:crypto";
import { describe, expect, expectTypeOf, it } from "vitest";
import { AbsentBlob, Blob, blobAt, type Link, readBlob } from "../src/index.ts";

const blob = new Blob(new TextEncoder().encode("a blob"));
const other = new Blob(new TextEncoder().encode("another"));

describe("a blob", () => {
  it("is linked by the SHA-256 of its bytes", () => {
    expect(blob.link).toBe(`sha256:${createHash("sha256").update(blob.bytes).digest("hex")}`);
  });

  it("is, to the compiler, neither an array alone, nor a link written beside one, nor a value typed `Blob` spread with another link", () => {
    expectTypeOf<Uint8Array>().not.toExtend<Blob<unknown>>();
    expectTypeOf<{ readonly bytes: Uint8Array; readonly link: Link<never> }>().not.toExtend<Blob<unknown>>();
    const spread = { ...blob, link: other.link };
    expectTypeOf<typeof spread>().not.toExtend<Blob<unknown>>();
  });
});

describe("the blob at a link", () => {
  const reader = new Map([
    [blob.link, blob],
    [other.link, blob],
  ]);

  it("is the one that the reader gives, or none", async () => {
    expect(await blobAt(reader, blob.link)).toBe(blob);
    expect(await blobAt(new Map(), blob.link)).toBeUndefined();
    expect(await readBlob(reader, blob.link)).toBe(blob);
    await expect(readBlob(new Map(), blob.link)).rejects.toThrow(AbsentBlob);
  });

  it("is refused where the link does not name it", async () => {
    await expect(blobAt(reader, other.link)).rejects.toThrow(`the blob given for ${other.link} is another blob`);
    await expect(readBlob(reader, other.link)).rejects.toThrow(`the blob given for ${other.link} is another blob`);
  });
});
