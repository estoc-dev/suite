import { type Blob, decodeBlob, encodeObject, schemaRoot, type TaggedObject } from "@estoc/object";
import { type InputReads, roots } from "@estoc/query";
import { link, schema } from "@estoc/schema";
import { BlobsBackend, type SqliteStore, Store } from "@estoc/store";
import { runOn, sql } from "@estoc/store/sqlite";
import { describe, expect, it } from "vitest";
import { describeRowsReadOf } from "../../query/test/rows-read.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { MemoryQueryable } from "../src/index.ts";

describeRowsReadOf((store, functions) => new MemoryQueryable(store, functions));

const pointer = schema("Pointer", { to: link() });
const pointerTo = (linked: Blob) => encodeObject(pointer, { to: linked });

const plain = decodeBlob(new TextEncoder().encode("plain"));
const inner = pointerTo(plain);
const outer = pointerTo(inner);

async function storeGiven(...given: readonly TaggedObject[]): Promise<SqliteStore> {
  const store = new Store(new BlobsBackend(memoryDatabase()));
  await store.commit({ roots: given, at: 0 });
  return store;
}

const readsOf = async (store: SqliteStore): Promise<InputReads> =>
  new MemoryQueryable(store).readsOf(await store.readHead());

describe("the roots of a snapshot, read as the input of a query", () => {
  it.for([
    ["a root", outer],
    ["a plain blob in the closure of a root", plain],
    ["the schema of schemas", schemaRoot],
  ] as const)("are read of no store that has lost %s", async ([, lost]) => {
    const store = await storeGiven(outer);
    runOn(store.connection, sql`DELETE FROM blobs WHERE link = ${lost.link}`);
    await expect((await readsOf(store)).bind(roots).readRoots()).rejects.toMatchObject({
      name: "AbsentBlob",
      link: lost.link,
    });
  });
});
