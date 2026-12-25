import { type Blob, Closure, DataObject, encodeObject, type Link, Reference } from "@estoc/object";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { describe, expect, it } from "vitest";
import { BlobsBackend, Store } from "../src/index.ts";
import { sortedLinksIn } from "./blobs-backend.ts";
import { memoryDatabase } from "./databases.ts";

const keySchema = schema("Key", { name: string(), secret: link() });
const secretOf = (...bytes: number[]) => encodeObject(secretSchema, { bytes: Uint8Array.from(bytes) });
const keyTo = (secret: Blob, name: string) => encodeObject(keySchema, { name, secret: Reference.fromBlob(secret) });
const closureAt = async (store: Store, link: Link<unknown>) =>
  Closure.readFrom(await (await store.snapshot()).readObject(link));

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
});
