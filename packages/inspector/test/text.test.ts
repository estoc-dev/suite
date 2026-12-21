import { schemaRoot } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { messageOf, quantityOf, textOf } from "../src/text.ts";

describe("the text of bytes", () => {
  it.each(["hello", "簽名", "one\ttwo\r\nthree\n"])("is %j where they are its UTF-8", (text) => {
    expect(textOf(new TextEncoder().encode(text))).toBe(text);
  });

  it("is that of the schema root", () => {
    expect(textOf(schemaRoot.bytes)).toBe("Estoc Schema");
  });

  it.each([
    ["bytes that are not UTF-8", Uint8Array.of(0x89, 0x50, 0x4e, 0x47)],
    ["a control character", Uint8Array.of(0x61, 0x00)],
    ["a control character beyond ASCII", Uint8Array.of(0xc2, 0x85)],
  ])("is none for %s", (_, bytes) => {
    expect(textOf(bytes)).toBeUndefined();
  });
});

describe("the text of a quantity", () => {
  it.each([
    [0, "0 bytes"],
    [1, "1 byte"],
    [1234, "1,234 bytes"],
  ])("of %i is %j", (count, text) => {
    expect(quantityOf(count, "byte", "bytes")).toBe(text);
  });
});

describe("the message of what was thrown", () => {
  it("is that of an error, and the text of anything else", () => {
    expect(messageOf(new Error("not a schema"))).toBe("not a schema");
    expect(messageOf("not a schema")).toBe("not a schema");
  });
});
