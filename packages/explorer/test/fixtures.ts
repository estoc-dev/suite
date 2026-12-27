import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Blob,
  type DataOf,
  decodeBlob,
  encodeObject,
  Reference,
  type SchemaObject,
  schemaRoot,
} from "@estoc/object";
import { FunctionTable, type Queryable, QueryableSnapshot, type RowQuery } from "@estoc/query";
import { link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { onTestFinished } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import { newRecordStore } from "../../record/test/stores.ts";
import { explorerApp } from "../src/app.ts";

export const noteSchema = schema("Note", { text: string(), image: optional(link()) });
export const image = decodeBlob(new TextEncoder().encode("not an object"));
export const note = encodeObject(noteSchema, { text: "with an image", image: Reference.fromBlob(image) });

export const noteBlobs: readonly Blob[] = [schemaRoot, noteSchema, image, note];

export async function makeTemporaryFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "explorer-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return folder;
}

export const memoryQueryable = (): Queryable =>
  new TableQueryable(
    newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(explorerApp.functions),
  );

export async function dataIn<F extends SchemaObject>(queryable: Queryable, rows: RowQuery<F>): Promise<DataOf<F>[]> {
  const snapshot = new QueryableSnapshot(queryable, await queryable.store.snapshot());
  return (await readRows(snapshot, rows)).map(({ data }) => data);
}
