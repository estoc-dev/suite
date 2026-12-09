import {
  CollectionQueryable,
  FunctionTable,
  type Index,
  NamedFunction,
  rowsInOrderOf,
  type UniformCollection,
} from "@estoc/collection";
import {
  encodeObject,
  type Implementation,
  type Link,
  LinkValue,
  readObjectNaming,
  type ValueMap,
} from "@estoc/object";
import { type DataOf, link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { recordedWrittenObjects, writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { type Lineage, type LineageNodeObject, lineageNodeSchema, lineages } from "../src/index.ts";

const note = schema("Note", { text: string() });
const first = encodeObject(note, { text: "first" });
const second = encodeObject(note, { text: "second" });
const third = encodeObject(note, { text: "third" });
const other = encodeObject(note, { text: "other" });

const headSchema = schema("Head", { of: link(), head: link<LineageNodeObject>() });
type Head = DataOf<typeof headSchema>;
type HeadIndex = Index<Head>;

const writtenObjects = recordedWrittenObjects.linksAt("object");

const headsOfEachLineage = (label: string, headsOf: (lineage: Lineage) => Iterable<Head>) =>
  new NamedFunction(crypto.randomUUID(), label, headSchema, async function* ({ link }, reader) {
    const head = await readObjectNaming(reader, link, lineageNodeSchema);
    if (head !== undefined) yield* headsOf(await lineages.read(head.link, reader));
  });

const headsOfEachSeries = headsOfEachLineage("heads of series", ({ first, head }) => [
  { of: new LinkValue(first.link), head: new LinkValue(head.link) },
]);
const headsOfEachItem = headsOfEachLineage("heads of items", ({ items, head }) =>
  items.map((item) => ({ of: new LinkValue(item), head: new LinkValue(head.link) })),
);
const headsOfSeries: HeadIndex = writtenObjects.rowsOfFunction(headsOfEachSeries);
const headsOfItems: HeadIndex = writtenObjects.rowsOfFunction(headsOfEachItem);

const newQueryable = (...functions: readonly NamedFunction<ValueMap>[]) =>
  new CollectionQueryable(
    new Store(new BlobsBackend(nodeDatabase())),
    new FunctionTable([headsOfEachSeries, headsOfEachItem, ...functions]),
  );

async function recordHeads(queryable: CollectionQueryable, ...chains: readonly Lineage[]) {
  const notes = [first, second, third, other].map(({ bytes }) => bytes);
  const heads = chains.map(({ head }) => head.link);
  await queryable.store.commit({
    roots: heads,
    blobs: [...chains.flatMap(({ blobs }) => blobs), ...notes, ...note.blobs],
  });
  await queryable.store.commit(writtenObjectsOf(heads, Date.now()));
}

async function readHeads(
  queryable: CollectionQueryable,
  rows: UniformCollection<Head>,
  key: Link<unknown>,
): Promise<Link<LineageNodeObject>[]> {
  const heads: Link<LineageNodeObject>[] = [];
  for (const { data } of await rowsInOrderOf(
    rows
      .rowsWhere("of", new LinkValue(key))
      .boundTo(queryable.collectionOf(await queryable.store.snapshot()))
      .orderedBy("head"),
  ))
    heads.push(data.head.link);
  return heads;
}

describe("a lineage written to a store", () => {
  it("is read from its head, back to its first node", async () => {
    const queryable = newQueryable();
    const lineage = lineages.startingWith(first).appending(second);
    await recordHeads(queryable, lineage);
    const loadedLineage = await lineages.read(lineage.head.link, queryable.store);
    expect(loadedLineage.first.link).toBe(lineage.first.link);
    expect(loadedLineage.items).toEqual([first.link, second.link]);
  });

  it("goes into an index by series with every head of the series that is recorded", async () => {
    const queryable = newQueryable();
    const trunk = lineages.startingWith(first);
    const branch = trunk.appending(second);
    const otherBranch = trunk.appending(third);
    await recordHeads(queryable, trunk);
    await recordHeads(queryable, branch, otherBranch, lineages.startingWith(other));
    const heads = await readHeads(queryable, headsOfSeries, trunk.first.link);
    expect(heads.sort()).toEqual([trunk.head.link, branch.head.link, otherBranch.head.link].sort());
  });

  it("goes into an index by item under each version it holds, those before its head among them", async () => {
    const queryable = newQueryable();
    const lineage = lineages.startingWith(first).appending(second).appending(first);
    await recordHeads(queryable, lineage, lineages.startingWith(other));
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
const notes = lineages.schemaLineageOf([v1, v2]);

describe("an index that reads by a schema lineage", () => {
  it("holds the rows of the written objects of every version, and none of another schema", async () => {
    const titled = schema("Titled", { text: string(), title: string() });
    const titledNotesOfBlob = new NamedFunction(
      crypto.randomUUID(),
      "titled notes",
      titled,
      async function* ({ link, bytes }, reader) {
        if (!notes.hasSchemaNamedBy(bytes)) return;
        const { text, title } = await notes.read(link, reader);
        yield { text, title: title ?? "" };
      },
    );
    const queryable = newQueryable(titledNotesOfBlob);
    await recordHeads(queryable, lineages.startingWith(first));
    const untitled = encodeObject(note, { text: "untitled" });
    const titledObject = encodeObject(titledNote, { title: "Greeting", body: "titled" });
    await queryable.store.commit({
      roots: [untitled.link, titledObject.link],
      blobs: [untitled.bytes, titledObject.bytes, ...notes.blobs],
    });
    await queryable.store.commit(writtenObjectsOf([untitled.link, titledObject.link], Date.now()));
    const titledNotes = writtenObjects.rowsOfFunction(titledNotesOfBlob);
    const rows: DataOf<typeof titled>[] = [];
    for (const { data } of await rowsInOrderOf(
      titledNotes.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy("text"),
    ))
      rows.push(data);
    expect(rows).toEqual([
      { text: "titled", title: "Greeting" },
      { text: "untitled", title: "" },
    ]);
  });
});
