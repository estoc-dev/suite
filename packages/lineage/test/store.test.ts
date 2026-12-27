import {
  type Blob,
  type DataOf,
  encodeObject,
  type Implementation,
  type Link,
  Reference,
  type SchemaObject,
} from "@estoc/object";
import {
  ascending,
  FunctionTable,
  NamedFunction,
  type Queryable,
  QueryableSnapshot,
  type RowQuery,
} from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { recordedWrittenObjects, writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import { Lineage, type LineageNodeObject, lineageNodeSchema, readLineage, SchemaLineage } from "../src/index.ts";

const note = schema("Note", { text: string() });
const first = encodeObject(note, { text: "first" });
const second = encodeObject(note, { text: "second" });
const third = encodeObject(note, { text: "third" });
const other = encodeObject(note, { text: "other" });

const headSchema = schema("Head", { key: link(), head: link<LineageNodeObject>() });
type Head = DataOf<typeof headSchema>;
type HeadIndex = RowQuery<typeof headSchema>;

const writtenObjects = recordedWrittenObjects.blobsLinkedAt("object");

const headsOfEachLineage = (label: string, keysOf: (lineage: Lineage) => Promise<readonly Blob[]>) =>
  new NamedFunction(crypto.randomUUID(), label, headSchema, async function* (object): AsyncGenerator<Head> {
    if (object.type !== lineageNodeSchema.link) return;
    const lineage = await readLineage(object);
    for (const key of await keysOf(lineage))
      yield { key: Reference.fromBlob(key), head: Reference.fromBlob(lineage.object) };
  });

const headsOfEachSeries = headsOfEachLineage("heads of series", async ({ first }) => [first]);
const headsOfEachItem = headsOfEachLineage("heads of items", ({ nodes }) =>
  Promise.all(nodes.map((node) => node.readLinkedBlob(node.data.item.link))),
);
const headsOfSeries: HeadIndex = writtenObjects.rowsOfFunction(headsOfEachSeries);
const headsOfItems: HeadIndex = writtenObjects.rowsOfFunction(headsOfEachItem);

const newQueryable = (...functions: readonly NamedFunction<SchemaObject>[]) =>
  new TableQueryable(
    newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable([headsOfEachSeries, headsOfEachItem, ...functions]),
  );

async function recordHeads(queryable: Queryable, ...chains: readonly Lineage[]) {
  const heads = chains.map(({ object }) => object);
  await wrappedStoreOf(queryable.store).commit({ roots: heads });
  await queryable.store.commit({ roots: writtenObjectsOf(heads, Date.now()) });
}

async function readHeads(
  queryable: Queryable,
  rows: RowQuery<typeof headSchema>,
  key: Link<unknown>,
): Promise<Link<LineageNodeObject>[]> {
  const heads: Link<LineageNodeObject>[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
    rows.rowsWhere("key", key).orderedBy(ascending("head")),
  ))
    heads.push(data.head.link);
  return heads;
}

describe("a lineage written to a store", () => {
  it("is read from its head, back to its first node", async () => {
    const queryable = newQueryable();
    const lineage = Lineage.startingWith(first).appending(second);
    await recordHeads(queryable, lineage);
    const loadedLineage = await readLineage(await (await queryable.store.snapshot()).readObject(lineage.link));
    expect(loadedLineage.first.link).toBe(lineage.first.link);
    expect(loadedLineage.items).toEqual([first.link, second.link]);
  });

  it("goes into an index by series with every head of the series that is recorded", async () => {
    const queryable = newQueryable();
    const trunk = Lineage.startingWith(first);
    const branch = trunk.appending(second);
    const otherBranch = trunk.appending(third);
    await recordHeads(queryable, trunk);
    await recordHeads(queryable, branch, otherBranch, Lineage.startingWith(other));
    const heads = await readHeads(queryable, headsOfSeries, trunk.first.link);
    expect(heads.sort()).toEqual([trunk.link, branch.link, otherBranch.link].sort());
  });

  it("goes into an index by item under each version it holds, those before its head among them", async () => {
    const queryable = newQueryable();
    const lineage = Lineage.startingWith(first).appending(second).appending(first);
    await recordHeads(queryable, lineage, Lineage.startingWith(other));
    expect(await readHeads(queryable, headsOfItems, second.link)).toEqual([lineage.link]);
    expect(await readHeads(queryable, headsOfItems, first.link)).toEqual([lineage.link]);
    expect(await readHeads(queryable, headsOfItems, third.link)).toEqual([]);
  });
});

interface TitledText {
  readonly title?: string;
  readonly text: string;
}

const titledNote = schema("Note", { title: string(), body: string() });
const v1: Implementation<TitledText, typeof note> = {
  schema: note,
  read: ({ data }) => ({ text: data.text }),
};
const v2: Implementation<TitledText, typeof titledNote> = {
  schema: titledNote,
  read: ({ data }) => ({ title: data.title, text: data.body }),
};
const notes = new SchemaLineage([v1, v2]);

describe("an index that reads by a schema lineage", () => {
  it("holds the rows of the written objects of every version, and none of another schema", async () => {
    const titledRowSchema = schema("Titled", { text: string(), title: string() });
    const titledNotesOfObject = new NamedFunction(
      crypto.randomUUID(),
      "titled notes",
      titledRowSchema,
      async function* (object) {
        if (!notes.hasSchemaNamedBy(object)) return;
        const { text, title } = await notes.read(object);
        yield { text, title: title ?? "" };
      },
    );
    const queryable = newQueryable(titledNotesOfObject);
    await recordHeads(queryable, Lineage.startingWith(first));
    const untitledObject = encodeObject(note, { text: "untitled" });
    const titledObject = encodeObject(titledNote, { title: "Greeting", body: "titled" });
    await wrappedStoreOf(queryable.store).commit({ roots: [untitledObject, titledObject] });
    await queryable.store.commit({ roots: writtenObjectsOf([untitledObject, titledObject], Date.now()) });
    const titledNotes = writtenObjects.rowsOfFunction(titledNotesOfObject);
    const rows: DataOf<typeof titledRowSchema>[] = [];
    for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
      titledNotes.orderedBy(ascending("text")),
    ))
      rows.push(data);
    expect(rows).toEqual([
      { text: "titled", title: "Greeting" },
      { text: "untitled", title: "" },
    ]);
  });
});
