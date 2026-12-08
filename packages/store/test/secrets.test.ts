import { encodeObject, type Link, LinkValue, linkOf } from "@estoc/object";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { sendableBlobs } from "../src/index.ts";

const keySchema = schema("Key", { name: string(), secret: link() });
const secretOf = (...bytes: number[]) => encodeObject(secretSchema, { bytes: Uint8Array.from(bytes) });
const keyTo = (secret: { readonly link: Link<unknown> }, name: string) =>
  encodeObject(keySchema, { name, secret: new LinkValue(secret.link) });

describe("sendableBlobs", () => {
  it("throws at a Secret among the blobs, and names it", () => {
    const secret = secretOf(7);
    const key = keyTo(secret, "a");
    expect(() => [...sendableBlobs([key.bytes, secret.bytes, ...keySchema.blobs])]).toThrow(
      `${secret.link} is a Secret, which is not sent`,
    );
  });

  it("gives an object that links to a Secret, the schema of Secrets, and what is no object", () => {
    const key = keyTo(secretOf(7), "a");
    const image = new TextEncoder().encode("an image");
    const blobs = [key.bytes, ...keySchema.blobs, ...secretSchema.blobs, image];
    expect([...sendableBlobs(blobs)]).toEqual(blobs);
    expect(linkOf(image)).not.toBe(secretSchema.link);
  });
});
