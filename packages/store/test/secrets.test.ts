import { Blob, Closure, DataObject, encodeObject, type Link, Reference, schemaRoot } from "@estoc/object";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { BlobsBackend, recordSchema, Store, sendableBlobs } from "../src/index.ts";
import { sortedLinksIn } from "./blobs-backend.ts";
import { memoryDatabase } from "./databases.ts";

const keySchema = schema("Key", { name: string(), secret: link() });
const secretOf = (...bytes: number[]) => encodeObject(secretSchema, { bytes: Uint8Array.from(bytes) });
const keyTo = (secret: Blob, name: string) => encodeObject(keySchema, { name, secret: Reference.fromBlob(secret) });
const closureAt = async (store: Store, link: Link<unknown>) =>
  store.snapshot().then(async (snapshot) => Closure.readFrom(await snapshot.readObject(link), snapshot));

describe("sendableBlobs", () => {
  it("throws at a Secret among the blobs, and names it", () => {
    const secret = secretOf(7);
    const key = keyTo(secret, "a");
    expect(() => [...sendableBlobs([key, secret, keySchema, schemaRoot])]).toThrow(
      `${secret.link} is a Secret, which is not sent`,
    );
  });

  it("gives an object that links to a Secret, the schema of Secrets, and what is no object", () => {
    const key = keyTo(secretOf(7), "a");
    const image = new Blob(new TextEncoder().encode("an image"));
    const blobs = [key, keySchema, secretSchema, schemaRoot, image];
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
    await store.commit({ roots: [key] });
    const readSecret = await (await store.snapshot()).readObject(secret.link);
    expect(new DataObject(readSecret, secretSchema).data.bytes).toEqual(Uint8Array.of(7));
    expect(await sortedLinksIn(backend)).toContain(secret.link);
    expect([...(await closureAt(store, key.link)).blobs.keys()]).toContain(secret.link);
  });

  it("records a statement with the Secret it links to, which the closure of its Record holds", async () => {
    const store = new Store(new BlobsBackend(memoryDatabase()));
    const secret = secretOf(7);
    const key = keyTo(secret, "a");
    await store.commit({ statements: [key] });
    const record = encodeObject(recordSchema, { object: Reference.fromBlob(key) });
    expect([...(await closureAt(store, record.link)).blobs.keys()]).toEqual(
      expect.arrayContaining([key.link, secret.link]),
    );
  });
});
