import { type Blob, decodeBlob } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { Collection } from "../src/index.ts";

const blobOf = (text: string): Blob => decodeBlob(new TextEncoder().encode(text));
const [one, other, apart] = [blobOf("one"), blobOf("other"), blobOf("apart")];

describe("a collection", () => {
  it("gives each of its members once, and counts one for a link that two of the members given have", () => {
    const collection = new Collection([one, other, blobOf("one")]);
    expect(Array.from(collection, ({ link }) => link).toSorted()).toEqual([one.link, other.link].toSorted());
    expect(collection.size).toBe(2);
  });

  it("gives for a link the member that has it, and none for the link of a blob that is no member", () => {
    const collection = new Collection([one, other]);
    expect(collection.get(one.link)).toBe(one);
    expect(collection.get(apart.link)).toBeUndefined();
  });
});
