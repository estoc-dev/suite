import { encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import { CollectionQueryable, recordedStatements } from "../src/index.ts";
import { functionsMade, heldLinksIn, indexOverObjects, recordedStatementsIn } from "./objects.ts";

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

describe("a store", () => {
  it("keeps a Secret as any blob: reads it, lists it among its blobs, and gives it in a closure", async () => {
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())));
    const secret = secretOf(7);
    const key = keyTo(secret, "a");
    await queryable.store.commit({
      roots: [key.link],
      blobs: [key.bytes, secret.bytes, ...keySchema.blobs, ...secretSchema.blobs],
    });
    expect((await readObject(queryable.store, secret.link, secretSchema)).data.bytes).toEqual(Uint8Array.of(7));
    expect(await heldLinksIn(queryable)).toContain(secret.link);
    expect([...(await queryable.store.closure(key.link)).keys()]).toContain(secret.link);
  });

  it("records a statement with the Secret it links to, and gives an index over records the link of the Secret", async () => {
    const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
    const secret = secretOf(7);
    const key = keyTo(secret, "a");
    await queryable.store.commit({
      statements: [key.link],
      blobs: [key.bytes, secret.bytes, ...keySchema.blobs, ...secretSchema.blobs],
    });
    const [row] = await listOf(
      recordedKeys.rowsWhere("name", "a").boundTo(queryable.collectionOf(await queryable.store.snapshot())),
    );
    expect(row?.data.secret.link).toBe(secret.link);
    expect(await recordedStatementsIn(queryable)).toEqual([key.link]);
  });
});
