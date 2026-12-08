import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { CollectionQueryable, recordedStatements } from "@estoc/collection";
import { encodeObject, type Link, LinkValue } from "@estoc/object";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { functionsMade, indexOverObjects } from "../../collection/test/objects.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { ReceiveBundleTask } from "../src/index.ts";
import { tasksAt } from "./tasks.ts";

const keySchema = schema("Key", { name: string(), secret: link() });
const secretOf = (...bytes: number[]) => encodeObject(secretSchema, { bytes: Uint8Array.from(bytes) });
const keyTo = (secret: { readonly link: Link<unknown> }, name: string) =>
  encodeObject(keySchema, { name, secret: new LinkValue(secret.link) });
const recordedKeys = indexOverObjects(recordedStatements, keySchema, keySchema, ({ data }) => [data]);

async function listOf<T>(links: AsyncIterable<T>): Promise<T[]> {
  const listed: T[] = [];
  for await (const link of links) listed.push(link);
  return listed;
}

describe("ReceiveBundleTask", () => {
  it("keeps a bundle that holds a Secret and what links to it, which records no key", async () => {
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
    const secret = secretOf(7);
    const key = keyTo(secret, "a");
    const bundle = decodeBundle(
      encodeBundle(key.link, [key.bytes, secret.bytes, ...keySchema.blobs, ...secretSchema.blobs]),
    );
    await tasksAt(queryable).run(new ReceiveBundleTask(bundle));
    expect(await queryable.store.get(secret.link)).toEqual(secret.bytes);
    expect(await listOf(recordedKeys.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
  });
});
