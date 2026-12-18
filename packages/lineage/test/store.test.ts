import {
  encodeObject,
  type Implementation,
  type Link,
  LinkValue,
  readObjectNaming,
  type ValueMap,
} from "@estoc/object";
import { ascending, FunctionTable, NamedFunction, type Queryable, QueryableSnapshot, type Rows } from "@estoc/query";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table";
import { recordedWrittenObjects, writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { Lineage, type LineageNodeObject, lineageNodeSchema, readLineage, SchemaLineage } from "../src/index.ts";

const note = schema("Note", { text: string() });
const first = encodeObject(note, { text: "first" });
const second = encodeObject(note, { text: "second" });
const third = encodeObject(note, { text: "third" });
const other = encodeObject(note, { text: "other" });

const headSchema = schema("Head", { key: link(), head: link<LineageNodeObject>() });
type Head = DataOf<typeof headSchema>;
type HeadIndex = Rows<Head>;

const writtenObjects = recordedWrittenObjects.blobsLinkedAt("object");

const headsOfEachLineage = (label: string, headsOf: (lineage: Lineage) => Iterable<Head>) =>
  new NamedFunction(crypto.randomUUID(), label, headSchema, async function* (closure) {
    const head = await readObjectNaming(closure, closure.root.link, lineageNodeSchema);
    if (head !== undefined) yield* headsOf(await readLineage(head.link, closure));
  });

const headsOfEachSeries = headsOfEachLineage("heads of series", ({ first, head }) => [
  { key: new LinkValue(first.link), head: new LinkValue(head.link) },
]);
const headsOfEachItem = headsOfEachLineage("heads of items", ({ items, head }) =>
  items.map((item) => ({ key: new LinkValue(item), head: new LinkValue(head.link) })),
);
const headsOfSeries: HeadIndex = writtenObjects.rowsOfFunction(headsOfEachSeries);
const headsOfItems: HeadIndex = writtenObjects.rowsOfFunction(headsOfEachItem);

const newQueryable = (...functions: readonly NamedFunction<ValueMap>[]) =>
  new TableQueryable(
    new Store(new BlobsBackend(nodeDatabase())),
    new FunctionTable([headsOfEachSeries, headsOfEachItem, ...functions]),
  );

async function recordHeads(queryable: Queryable, ...chains: readonly Lineage[]) {
  const heads = chains.map(({ head }) => head.link);
  await queryable.store.commit({
    roots: heads,
    blobs: [...chains.flatMap(({ blobs }) => blobs), first, second, third, other, ...note.blobs],
  });
  await queryable.store.commit(writtenObjectsOf(heads, Date.now()));
}

async function readHeads(
  queryable: Queryable,
  rows: Rows<Head>,
  key: Link<unknown>,
): Promise<Link<LineageNodeObject>[]> {
  const heads: Link<LineageNodeObject>[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
    rows.rowsWhere("key", new LinkValue(key)).orderedBy(ascending("head")),
  ))
    heads.push(data.head.link);
  return heads;
}

describe("a lineage written to a store", () => {
  it("is read from its head, back to its first node", async () => {
    const queryable = newQueryable();
    const lineage = Lineage.startingWith(first).appending(second);
    await recordHeads(queryable, lineage);
    const loadedLineage = await readLineage(lineage.head.link, queryable.store);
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
    expect(heads.sort()).toEqual([trunk.head.link, branch.head.link, otherBranch.head.link].sort());
  });

  it("goes into an index by item under each version it holds, those before its head among them", async () => {
    const queryable = newQueryable();
    const lineage = Lineage.startingWith(first).appending(second).appending(first);
    await recordHeads(queryable, lineage, Lineage.startingWith(other));
    expect(await readHeads(queryable, headsOfItems, second.link)).toEqual([lineage.head.link]);
    expect(await readHeads(queryable, headsOfItems, first.link)).toEqual([lineage.head.link]);
    expect(await readHeads(queryable, headsOfItems, third.link)).toEqual([]);
  });
});

interface TitledText {
  readonly title?: string;
  readonly text: string;
}

const titledNote = schema("Note", { title: string(), body: string() });
const v1: Implementation<TitledText, { readonly text: string }> = {
  schema: note,
  read: ({ data }) => ({ text: data.text }),
};
const v2: Implementation<TitledText, { readonly title: string; readonly body: string }> = {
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
      async function* (closure) {
        if (!notes.hasSchemaNamedBy(closure.root)) return;
        const { text, title } = await notes.read(closure.root.link, closure);
        yield { text, title: title ?? "" };
      },
    );
    const queryable = newQueryable(titledNotesOfObject);
    await recordHeads(queryable, Lineage.startingWith(first));
    const untitledObject = encodeObject(note, { text: "untitled" });
    const titledObject = encodeObject(titledNote, { title: "Greeting", body: "titled" });
    await queryable.store.commit({
      roots: [untitledObject.link, titledObject.link],
      blobs: [untitledObject, titledObject, ...notes.blobs],
    });
    await queryable.store.commit(writtenObjectsOf([untitledObject.link, titledObject.link], Date.now()));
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
