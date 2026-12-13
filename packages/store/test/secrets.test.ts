import { Bytes, encodeObject, type Link, LinkValue, readObject, type TypedObject } from "@estoc/object";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { BlobsBackend, recordSchema, Store, sendableBlobs } from "../src/index.ts";
import { firstLinksIn } from "./blobs-backend.ts";
import { memoryDatabase } from "./databases.ts";

const keySchema = schema("Key", { name: string(), secret: link() });
const secretOf = (...bytes: number[]) => encodeObject(secretSchema, { bytes: Uint8Array.from(bytes) });
const keyTo = (secret: { readonly link: Link<unknown> }, name: string) =>
  encodeObject(keySchema, { name, secret: new LinkValue(secret.link) });

describe("sendableBlobs", () => {
  it("throws at a Secret among the blobs, and names it", () => {
    const secret = secretOf(7);
    const key = keyTo(secret, "a");
    expect(() => [...sendableBlobs([key, secret, ...keySchema.blobs])]).toThrow(
      `${secret.link} is a Secret, which is not sent`,
    );
  });

  it("gives an object that links to a Secret, the schema of Secrets, and what is no object", () => {
    const key = keyTo(secretOf(7), "a");
    const image = new Bytes(new TextEncoder().encode("an image"));
    const blobs = [key, ...keySchema.blobs, ...secretSchema.blobs, image];
    expect([...sendableBlobs(blobs)]).toEqual(blobs);
    expect(image.link).not.toBe(secretSchema.link);
  });
});

describe("a store", () => {
  it("keeps a Secret as any blob: gives it, holds it among its blobs, and gives it in a closure", async () => {
    const backend = new BlobsBackend(memoryDatabase());
    const store = new Store(backend);
    const secret = secretOf(7);
    const key = keyTo(secret, "a");
    await store.commit({
      roots: [key.link],
      blobs: [key, secret, ...keySchema.blobs, ...secretSchema.blobs],
    });
    expect((await readObject(store, secret.link, secretSchema)).data.bytes).toEqual(Uint8Array.of(7));
    expect(await firstLinksIn(backend)).toContain(secret.link);
    expect([...(await store.closure(key.link)).blobs.keys()]).toContain(secret.link);
  });

  it("records a statement with the Secret it links to, which the closure of its Record holds", async () => {
    const store = new Store(new BlobsBackend(memoryDatabase()));
    const secret = secretOf(7);
    const key = keyTo(secret, "a");
    await store.commit({
      statements: [key.link],
      blobs: [key, secret, ...keySchema.blobs, ...secretSchema.blobs],
    });
    const record = encodeObject(recordSchema, { object: new LinkValue(key.link as Link<TypedObject>) });
    expect([...(await store.closure(record.link)).blobs.keys()]).toEqual(
      expect.arrayContaining([key.link, secret.link]),
    );
  });
});
