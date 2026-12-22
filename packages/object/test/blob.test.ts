import { createHash } from "node:crypto";
import { describe, expect, expectTypeOf, it } from "vitest";
import { Blob, blobAt, type Link, type Reader } from "../src/index.ts";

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
  const reader: Reader = { get: async () => blob };
  const readerOfNothing: Reader = { get: async () => undefined };

  it("is the one that the reader gives, or none", async () => {
    expect(await blobAt(reader, blob.link)).toBe(blob);
    expect(await blobAt(readerOfNothing, blob.link)).toBeUndefined();
  });

  it("is refused where the link does not name it", async () => {
    await expect(blobAt(reader, other.link)).rejects.toThrow(`the blob given for ${other.link} is another blob`);
  });
});
