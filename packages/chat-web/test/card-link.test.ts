import { describe, expect, it } from "vitest";
import { cardFileIn, cardFragmentOf } from "../src/card-link.ts";

describe("the fragment of a card file", () => {
  it("is a number sign and then letters, digits, hyphens and underscores alone, and gives the file back", () => {
    const file = Uint8Array.from({ length: 256 }, (_, index) => index);
    const fragment = cardFragmentOf(file);
    expect(fragment).toMatch(/^#[A-Za-z0-9_-]+$/);
    expect(cardFileIn(fragment)).toEqual(file);
  });

  it("gives no file where the text after the number sign is not base64url", () => {
    expect(() => cardFileIn("#not a card")).toThrow();
  });
});
