import { describe, expect, it } from "vitest";
import { messageOf, sizeOf } from "../src/text.ts";

describe("the size of bytes", () => {
  it.each([
    [0, "0 bytes"],
    [1, "1 byte"],
    [1234, "1,234 bytes"],
  ])("of length %i is %s", (length, size) => {
    expect(sizeOf(new Uint8Array(length))).toBe(size);
  });
});

describe("the message of what was thrown", () => {
  it("is that of an error, and the text of anything else", () => {
    expect(messageOf(new Error("not a schema"))).toBe("not a schema");
    expect(messageOf("not a schema")).toBe("not a schema");
  });
});
