import { Blob } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { type Address, fragmentOf, parseAddress, parseFragment } from "../src/address.ts";

const { link } = new Blob(Uint8Array.of(1));
const bundleUrl = "https://example.com/a%20post.eof?version=2";

describe("the fragment of an address", () => {
  it.each<[string, Address]>([
    ["a blob of the file chosen", { link }],
    ["the root of the bundle at a URL", { bundleUrl }],
    ["a blob of the bundle at a URL", { bundleUrl, link }],
  ])("names %s", (_, address) => {
    expect(parseFragment(fragmentOf(address))).toEqual(address);
  });

  it("is empty for the root of the file chosen", () => {
    expect(fragmentOf({})).toBe("");
    expect(parseFragment("")).toEqual({});
  });

  it("holds the URL of a bundle and the link as one encoded text", () => {
    expect(fragmentOf({ bundleUrl: "https://example.com/post.eof", link })).toBe(
      `#https%3A%2F%2Fexample.com%2Fpost.eof%23${link.replace(":", "%3A")}`,
    );
  });
});

describe("the address in a fragment", () => {
  it("is read from a URL that was written without encoding it", () => {
    expect(parseFragment(`#https://example.com/post.eof#${link}`)).toEqual({
      bundleUrl: "https://example.com/post.eof",
      link,
    });
  });

  it.each(["#", "#blobs", `#${link.toUpperCase()}`, `#${link}0`, "#post.eof", "#https%3A%2F%2Fexample.com%2"])(
    "names nothing for %s",
    (fragment) => {
      expect(parseFragment(fragment)).toEqual({});
    },
  );
});

describe("the address in a text", () => {
  it("is the root of a bundle where the fragment of the URL is not a link", () => {
    expect(parseAddress("https://example.com/post.eof#top")).toEqual({ bundleUrl: "https://example.com/post.eof" });
  });
});
