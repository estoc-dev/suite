import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { type Blob, encodeObject, Reference, schemaRoot } from "@estoc/object";
import { QueryableSnapshot, recordedStatements } from "@estoc/query";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table";
import { describe, expect, it } from "vitest";
import { functionsMade, rowsOverObjects } from "../../query/test/functions.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { ReceiveBundleTask } from "../src/index.ts";
import { tasksAt } from "./tasks.ts";

const keySchema = schema("Key", { name: string(), secret: link() });
const secretOf = (...bytes: number[]) => encodeObject(secretSchema, { bytes: Uint8Array.from(bytes) });
const keyTo = (secret: Blob, name: string) => encodeObject(keySchema, { name, secret: Reference.fromBlob(secret) });
const recordedKeys = rowsOverObjects(recordedStatements, keySchema, keySchema, ({ data }) => [data]);

describe("ReceiveBundleTask", () => {
  it("keeps a bundle that holds a Secret and what links to it, which records no key", async () => {
    const queryable = new TableQueryable(
      new Store(new BlobsBackend(memoryDatabase())),
      memoryDatabase(),
      functionsMade(),
    );
    const secret = secretOf(7);
    const key = keyTo(secret, "a");
    const bundle = decodeBundle(encodeBundle(key.link, [key, secret, keySchema, schemaRoot, secretSchema, schemaRoot]));
    await tasksAt(queryable).run(new ReceiveBundleTask(bundle.root));
    expect(await queryable.store.get(secret.link)).toMatchObject({ bytes: secret.bytes });
    expect(await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsOf(recordedKeys)).toEqual([]);
  });
});
