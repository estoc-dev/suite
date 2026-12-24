import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Blob,
  type DataOf,
  encodeObject,
  PlainBlob,
  Reference,
  type SchemaObject,
  schemaRoot,
} from "@estoc/object";
import { FunctionTable, type Queryable, QueryableSnapshot, type Rows } from "@estoc/query";
import { link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table";
import { onTestFinished } from "vitest";
import { explorerApp } from "../src/app.ts";

export const noteSchema = schema("Note", { text: string(), image: optional(link()) });
export const image = new PlainBlob(new TextEncoder().encode("not an object"));
export const note = encodeObject(noteSchema, { text: "with an image", image: Reference.fromBlob(image) });

export const noteBlobs: readonly Blob[] = [schemaRoot, noteSchema, image, note];

export async function makeTemporaryFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "explorer-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return folder;
}

export const memoryQueryable = (): Queryable =>
  new TableQueryable(
    new Store(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(explorerApp.functions),
  );

export async function dataIn<F extends SchemaObject>(queryable: Queryable, rows: Rows<F>): Promise<DataOf<F>[]> {
  const snapshot = new QueryableSnapshot(queryable, await queryable.store.snapshot());
  return (await snapshot.rowsOf(rows)).map(({ data }) => data);
}
