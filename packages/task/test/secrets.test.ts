import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { type Blob, Closure, decodeBlob, encodeObject, schemaRoot } from "@estoc/object";
import { QueryableSnapshot } from "@estoc/query";
import { recordOf, statements } from "@estoc/record";
import { link, schema, secretSchema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { assert, describe, expect, it } from "vitest";
import { functionsMade, rowsOverObjects } from "../../query/test/functions.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { newRecordStore } from "../../record/test/stores.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { sendableBlobs } from "../src/index.ts";
import { receiveBundle, tasksAt } from "./tasks.ts";

const keySchema = schema("Key", { name: string(), secret: link() });
const secretOf = (...bytes: number[]) => encodeObject(secretSchema, { bytes: Uint8Array.from(bytes) });
const keyTo = (secret: Blob, name: string) => encodeObject(keySchema, { name, secret });
const recordedKeys = rowsOverObjects(statements, keySchema, keySchema, async function* (key) {
  yield { ...key.data, secret: await key.readLinkedBlob(key.data.secret.link) };
});

describe("sendableBlobs", () => {
  it("throws at a Secret among the blobs, and names it", () => {
    const secret = secretOf(7);
    const key = keyTo(secret, "a");
    expect(() => [...sendableBlobs([key, secret, keySchema, schemaRoot])]).toThrow(
      `${secret.link} is a Secret, which is not sent`,
    );
  });

  it("throws at a Secret that a store gives", async () => {
    const store = new Store(new BlobsBackend(memoryDatabase()));
    const secret = secretOf(7);
    await store.commit({ roots: [keyTo(secret, "a")] });
    const secretGiven = await store.get(secret.link);
    assert.exists(secretGiven);
    expect(() => [...sendableBlobs([secretGiven])]).toThrow(`${secret.link} is a Secret, which is not sent`);
  });

  it("gives an object that links to a Secret, the schema of Secrets, and what is no object", () => {
    const key = keyTo(secretOf(7), "a");
    const image = decodeBlob(new TextEncoder().encode("an image"));
    const blobs = [key, keySchema, secretSchema, schemaRoot, image];
    expect([...sendableBlobs(blobs)]).toEqual(blobs);
    expect(image.link).not.toBe(secretSchema.link);
  });
});

describe("a store that a statement which links to a Secret is recorded in", () => {
  it("holds the Secret in the closure of the Record of the statement", async () => {
    const store = newRecordStore(new BlobsBackend(memoryDatabase()));
    const secret = secretOf(7);
    const key = keyTo(secret, "a");
    await store.commit({ roots: [key] });
    const record = await (await store.snapshot()).readObject(recordOf(key).link);
    expect([...(await Closure.readFrom(record)).blobs.keys()]).toEqual(expect.arrayContaining([key.link, secret.link]));
  });
});

describe("ReceiveBundleTask", () => {
  it("keeps a bundle that holds a Secret and what links to it, which records no key", async () => {
    const queryable = new TableQueryable(
      newRecordStore(new BlobsBackend(memoryDatabase())),
      memoryDatabase(),
      functionsMade(),
    );
    const secret = secretOf(7);
    const key = keyTo(secret, "a");
    const bundle = decodeBundle(encodeBundle(key.link, [key, secret, keySchema, schemaRoot, secretSchema, schemaRoot]));
    await receiveBundle(tasksAt(queryable), bundle);
    expect(await queryable.store.get(secret.link)).toMatchObject({ bytes: secret.bytes });
    expect(await readRows(new QueryableSnapshot(queryable, await queryable.store.snapshot()), recordedKeys)).toEqual(
      [],
    );
  });
});
