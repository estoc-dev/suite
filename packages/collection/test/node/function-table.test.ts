import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import type { SqliteDatabase } from "@estoc/store/sqlite";
import { describe, expect, it, onTestFinished } from "vitest";
import { type Collection, CollectionQueryable, FunctionTable, heldBlobs, indexOver } from "../../src/index.ts";
import { failuresOf } from "../objects.ts";
import { putNoteIn, textsNamed, textsOf } from "../texts.ts";

interface Files {
  readonly blobs: SqliteDatabase;
  readonly keptOutcomes: SqliteDatabase;
}

function openBlobs(database: SqliteDatabase): BlobsBackend {
  const backend = new BlobsBackend(database);
  onTestFinished(() => backend.close());
  return backend;
}

async function makeFilesHoldingNote(): Promise<Files> {
  const folder = await mkdtemp(join(tmpdir(), "function-table-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  const blobs = nodeDatabase(join(folder, "blobs.db"));
  await putNoteIn(openBlobs(blobs));
  return { blobs, keptOutcomes: nodeDatabase(join(folder, "outcomes.db")) };
}

const queryableOn = ({ blobs, keptOutcomes }: Files, functions: FunctionTable) =>
  new CollectionQueryable(new Store(openBlobs(blobs)), functions, keptOutcomes);

async function snapshotOn(files: Files, functions: FunctionTable): Promise<Collection> {
  const queryable = queryableOn(files, functions);
  return queryable.collectionOf(await queryable.store.snapshot());
}

describe("a queryable that keeps to the file another kept to", () => {
  it("reads an index of a function that the tables of the others lacked, which kept no failure of it", async () => {
    const files = await makeFilesHoldingNote();
    const texts = textsNamed();
    const index = indexOver(heldBlobs, texts);
    for (const functions of [new FunctionTable([]), new FunctionTable([textsNamed()])])
      await expect(textsOf(index.boundTo(await snapshotOn(files, functions)))).rejects.toThrow(
        `an index reads rows of Text of the function named ${texts.name}, and the table of functions holds none`,
      );
    const queryable = queryableOn(files, new FunctionTable([texts]));
    expect(await textsOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["read"]);
    expect(await failuresOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual([]);
  });

  it("refuses to read an index of a function its table lacks, though the other kept what the function gave", async () => {
    const files = await makeFilesHoldingNote();
    const texts = textsNamed();
    const index = indexOver(heldBlobs, texts);
    const queryable = queryableOn(files, new FunctionTable([texts]));
    expect(await textsOf(index.boundTo(queryable.collectionOf(await queryable.store.snapshot())))).toEqual(["read"]);
    await expect(textsOf(index.boundTo(await snapshotOn(files, new FunctionTable([]))))).rejects.toThrow(
      "the table of functions holds none",
    );
  });
});
