import { rootSchema } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { textOf } from "../src/index.ts";

describe("the text of bytes", () => {
  it.each(["hello", "簽名", "one\ttwo\r\nthree\n"])("is %j where they are its UTF-8", (text) => {
    expect(textOf(new TextEncoder().encode(text))).toBe(text);
  });

  it("is that of the root schema", () => {
    expect(textOf(rootSchema.bytes)).toMatch(/^Estoc Schema\n/);
  });

  it.each([
    ["bytes that are not UTF-8", Uint8Array.of(0x89, 0x50, 0x4e, 0x47)],
    ["a control character", Uint8Array.of(0x61, 0x00)],
    ["a control character beyond ASCII", Uint8Array.of(0xc2, 0x85)],
  ])("is none for %s", (_, bytes) => {
    expect(textOf(bytes)).toBeUndefined();
  });
});
