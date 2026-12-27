import { createHash } from "node:crypto";
import { describe, expect, expectTypeOf, it } from "vitest";
import { type Blob, computeLink, decodeBlob, type Link } from "../src/index.ts";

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
