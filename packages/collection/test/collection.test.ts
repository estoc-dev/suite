import {
  blobsOf,
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
  readObject,
} from "@estoc/object";
import { heldObjects, placedBlobs } from "@estoc/query";
import { array, type DataOf, link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, recordSchema, Store, sendableBlobs } from "@estoc/store";
import { assert, describe, expect, it, test } from "vitest";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  ascending,
  type Collection,
  CollectionQueryable,
  collectionOf,
  collectionSchema,
  heldBlobs,
  heldObjectsOf,
  recordedStatements,
  type Source,
  type UniformCollection,
} from "../src/index.ts";
import { failuresOf, functionGiving, functionsMade, heldLinksIn, indexOverObjects, indexOverRows } from "./objects.ts";

const noteSchema = schema("Note", { text: string(), about: optional(link()) });
const note = (text: string, about?: Link<unknown>) =>
  encodeObject(noteSchema, about === undefined ? { text } : { text, about: new LinkValue(about) });

const textSchema = schema("Text", { text: string(), note: link() });
type Text = DataOf<typeof textSchema>;

type TextRows = UniformCollection<Text>;

const textsAmong = (collection: Collection): TextRows =>
  collection.rowsOf(noteSchema).rowsTaking(textSchema).field("text", "text").link("note").rows();
const texts = textsAmong(heldBlobs);

const recordedTextIndexes = [
  textsAmong(recordedStatements),
  indexOverObjects(recordedStatements, noteSchema, textSchema, ({ link, data }) => [
    { text: data.text, note: new LinkValue(link) },
  ]),
];

const utf8 = (text: string) => new TextEncoder().encode(text);
const recordOf = (statement: Link<EncodedObject>) => encodeObject(recordSchema, { object: new LinkValue(statement) });

const newQueryable = () => new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());

async function keepIn(
  queryable: CollectionQueryable,
  objects: readonly EncodedObject[],
  blobs: Iterable<Uint8Array> = [],
) {
  await queryable.store.commit({
    roots: objects.map(({ link }) => link),
    blobs: [...objects.flatMap(blobsOf), ...blobs],
  });
}

async function collectionIn(queryable: CollectionQueryable, members: readonly Link<unknown>[]) {
  const collection = collectionOf(members);
  await keepIn(queryable, [collection]);
  return queryable.sourceOfCollection(collection.link);
}

async function rowDataOf(source: Source, rows: TextRows): Promise<Text[]> {
  const data: Text[] = [];
  for (const row of await source.rowsInOrderOf(rows.orderedBy(ascending("text")))) data.push(row.data);
  return data;
}

const textsOf = async (source: Source, rows: TextRows) => (await rowDataOf(source, rows)).map(({ text }) => text);

describe("a collection", () => {
  it("is the same object for the same members, in whatever order and however often they are given", () => {
    const [soup, salad, stew] = [note("soup").link, note("salad").link, note("stew").link];
    const collection = collectionOf([soup, salad, stew]);
    expect(collectionOf([stew, soup, salad, soup]).link).toBe(collection.link);
    expect(collection.data.members.map((member) => member.link)).toEqual([soup, salad, stew].sort());
  });

  it("is another object for other members", () => {
    const [soup, salad] = [note("soup").link, note("salad").link];
    expect(collectionOf([soup]).link).not.toBe(collectionOf([soup, salad]).link);
  });
});

describe("a collection that a store holds", () => {
  it("is given for the link that another object holds to it", async () => {
    const queryable = newQueryable();
    const soup = note("soup");
    const inner = collectionOf([soup.link]);
    const outer = collectionOf([inner.link]);
    await keepIn(queryable, [soup, inner, outer]);

    const listed = (await readObject(queryable.store, outer.link, collectionSchema)).data.members;
    const collections = await Promise.all(listed.map(({ link }) => queryable.sourceOfCollection(link)));
    const textsByCollection = collections.map(async (collection) => textsOf(collection, texts));
    expect(await Promise.all(textsByCollection)).toEqual([["soup"]]);
  });

  it("refuses rows of Placed Blob, as a Collection gives its members no place, whether or not there is a group", async () => {
    const queryable = newQueryable();
    const [soup, attachment] = [note("soup"), utf8("an attachment")];
    const [attachments, notes] = [collectionOf([linkOf(attachment)]), collectionOf([soup.link])];
    await keepIn(queryable, [soup, attachments, notes], [attachment]);
    const placedObjects = heldObjects
      .groupedBy("schema")
      .rowsOfEachGroup((group) => placedBlobs.rowsJoinedWhere(group).same("blob", "object").rows());
    const refusal = "a place is that of a blob in the store, and the members of a Collection are given none";

    const snapshot = await queryable.store.snapshot();
    const objects = await queryable.readsAt(snapshot).rowsOf(heldObjects);
    expect(await queryable.readsAt(snapshot).rowsOf(placedObjects)).toHaveLength(objects.length);
    for (const { link } of [attachments, notes]) {
      const collection = await queryable.sourceOfCollection(link);
      await expect(collection.rowsOf(placedObjects)).rejects.toThrow(refusal);
      await expect(collection.memberCountOf(placedObjects)).rejects.toThrow(refusal);
      await expect(collection.membersOf(placedObjects)).rejects.toThrow(refusal);
    }
  });

  it("is refused where the object is written to another schema", async () => {
    const queryable = newQueryable();
    const soup = note("soup");
    await keepIn(queryable, [soup]);
    await expect(queryable.sourceOfCollection(soup.link)).rejects.toThrow(
      `the object is written to ${noteSchema.link}, not to ${collectionSchema.link}`,
    );
  });

  it.each<[string, (first: LinkValue<unknown>, second: LinkValue<unknown>) => LinkValue<unknown>[], string]>([
    ["its members are out of the order of their links", (first, second) => [second, first], "held after an item"],
    ["it lists a member twice", (first) => [first, first], "held twice"],
  ])("is refused where %s", async (_, membersOf, problem) => {
    const queryable = newQueryable();
    const [first, second] = [note("soup"), note("salad")].sort((a, b) => (a.link < b.link ? -1 : 1));
    assert.exists(first);
    assert.exists(second);
    const members = membersOf(new LinkValue(first.link), new LinkValue(second.link));
    const bytes = objectFormat.encode(new ObjectValue(collectionSchema.link, { members }));
    await queryable.store.commit({
      roots: [linkOf(bytes)],
      blobs: [bytes, ...blobsOf(first), ...blobsOf(second), ...collectionSchema.blobs],
    });
    await expect(queryable.sourceOfCollection(linkOf(bytes))).rejects.toThrow(`#/members/1: ${problem}`);
  });
});

describe("an index read of the source of a collection that a store holds", () => {
  it("holds the rows that it gives in the store of the members, and none of another blob held", async () => {
    const queryable = newQueryable();
    const [soup, salad, stew] = [note("soup"), note("salad"), note("stew")];
    await keepIn(queryable, [soup, salad, stew]);
    const members: Link<unknown>[] = [soup.link, stew.link];
    const collection = await collectionIn(queryable, members);

    const rowsOfMembers = (await rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), texts)).filter(
      ({ note }) => members.includes(note.link),
    );
    expect(await rowDataOf(collection, texts)).toEqual(rowsOfMembers);
    expect(rowsOfMembers.map(({ text }) => text)).toEqual(["soup", "stew"]);
  });

  it("holds the same rows where a function gives them", async () => {
    const textsByFunction = indexOverObjects(heldObjectsOf(noteSchema), noteSchema, textSchema, ({ link, data }) => [
      { text: data.text, note: new LinkValue(link) },
    ]);
    const queryable = newQueryable();
    const [soup, salad] = [note("soup"), note("salad")];
    await keepIn(queryable, [soup, salad]);
    const collection = await collectionIn(queryable, [salad.link]);
    expect(await rowDataOf(collection, textsByFunction)).toEqual(await rowDataOf(collection, texts));
    expect(await textsOf(collection, textsByFunction)).toEqual(["salad"]);
  });

  it("holds the rows of the store where it lists every blob the store holds, of what is recorded as well", async () => {
    const queryable = newQueryable();
    const [soup, salad, stew] = [note("soup"), note("salad"), note("stew")];
    await queryable.store.commit({
      statements: [soup.link, stew.link],
      blobs: [soup.bytes, stew.bytes, ...noteSchema.blobs],
    });
    await keepIn(queryable, [salad]);

    const indexes = [texts, ...recordedTextIndexes];
    const rowsInQueryable: Text[][] = [];
    for (const index of indexes)
      rowsInQueryable.push(await rowDataOf(queryable.sourceAt(await queryable.store.snapshot()), index));
    expect(rowsInQueryable.map((rows) => rows.map(({ text }) => text))).toEqual([
      ["salad", "soup", "stew"],
      ["soup", "stew"],
      ["soup", "stew"],
    ]);

    const collection = await collectionIn(queryable, await heldLinksIn(queryable));
    const rowsInCollection: Text[][] = [];
    for (const index of indexes) rowsInCollection.push(await rowDataOf(collection, index));
    expect(rowsInCollection).toEqual(rowsInQueryable);
  });

  it("holds a row of a statement whose Record is a member, and none where only the statement is", async () => {
    const queryable = newQueryable();
    const [soup, salad] = [note("soup"), note("salad")];
    await queryable.store.commit({
      statements: [soup.link, salad.link],
      blobs: [soup.bytes, salad.bytes, ...noteSchema.blobs],
    });
    const collection = await collectionIn(queryable, [recordOf(soup.link).link, salad.link]);

    for (const index of recordedTextIndexes) {
      expect(await textsOf(queryable.sourceAt(await queryable.store.snapshot()), index)).toEqual(["salad", "soup"]);
      expect(await textsOf(collection, index)).toEqual(["soup"]);
    }
    expect(await textsOf(collection, texts)).toEqual(["salad"]);
  });

  it("reads the closure of a member from the store, and gives no row of its own to what is only there", async () => {
    const subjects = indexOverObjects(
      heldObjectsOf(noteSchema),
      noteSchema,
      textSchema,
      async function* ({ data }, reader) {
        if (data.about === undefined) return;
        const subject = await readObject(reader, data.about.link, noteSchema);
        yield { text: subject.data.text, note: data.about };
      },
    );
    const queryable = newQueryable();
    const soup = note("soup");
    const remark = note("a remark", soup.link);
    await keepIn(queryable, [remark, soup]);
    const collection = await collectionIn(queryable, [remark.link]);

    expect(await textsOf(collection, subjects)).toEqual(["soup"]);
    expect(await textsOf(collection, texts)).toEqual(["a remark"]);
  });

  it("reads what a row links to in the closure of a member, and has a failure of a member whose row links to any other blob held", async () => {
    const [soup, salad] = [note("soup"), note("salad")];
    const remark = note("a remark", soup.link);
    const rowsLinkedTo = (target: Link<unknown>) =>
      indexOverObjects(heldObjectsOf(noteSchema), noteSchema, textSchema, ({ data }) => [
        { text: data.text, note: new LinkValue(target) },
      ]);
    const [toSoup, toSalad] = [rowsLinkedTo(soup.link), rowsLinkedTo(salad.link)];
    const textsLinkedFrom = (rows: typeof toSoup) => textsAmong(rows.linksAt("note"));
    const queryable = newQueryable();
    await keepIn(queryable, [remark, soup, salad]);
    const collection = await collectionIn(queryable, [remark.link]);

    expect(await textsOf(collection, textsLinkedFrom(toSoup))).toEqual(["soup"]);
    expect(await failuresOf(collection, toSoup)).toEqual([]);
    expect(await textsOf(collection, textsLinkedFrom(toSalad))).toEqual([]);
    expect(await failuresOf(collection, toSalad)).toEqual([
      { input: remark.link, error: `a row of ${remark.link} links to ${salad.link}, which is not in its closure` },
    ]);
  });

  it("reads an index that it is over from the members as well", async () => {
    const shouted = indexOverRows(texts, textSchema, ({ data }) => [
      { text: data.text.toUpperCase(), note: data.note },
    ]);
    const queryable = newQueryable();
    const [soup, salad] = [note("soup"), note("salad")];
    await keepIn(queryable, [soup, salad]);
    const collection = await collectionIn(queryable, [soup.link]);
    expect(await textsOf(queryable.sourceAt(await queryable.store.snapshot()), shouted)).toEqual(["SALAD", "SOUP"]);
    expect(await textsOf(collection, shouted)).toEqual(["SOUP"]);
  });

  it("reads a member that is not an object as a blob held", async () => {
    const sizes = heldBlobs.rowsOfFunction(
      functionGiving(textSchema, ({ link, bytes }) => [{ text: String(bytes.length), note: new LinkValue(link) }]),
    );
    const queryable = newQueryable();
    const image = utf8("an image");
    const album = encodeObject(schema("Album", { images: array(link()) }), { images: [new LinkValue(linkOf(image))] });
    await keepIn(queryable, [album], [image]);
    const collection = await collectionIn(queryable, [linkOf(image)]);
    expect(await rowDataOf(collection, sizes)).toEqual([
      { text: String(image.length), note: new LinkValue(linkOf(image)) },
    ]);
  });

  it("counts its members as the blobs read, whatever the store comes to hold", async () => {
    const queryable = newQueryable();
    const [soup, salad] = [note("soup"), note("salad")];
    await keepIn(queryable, [soup, salad]);
    const collection = await collectionIn(queryable, [soup.link, salad.link]);
    expect(collection.blobCount).toBe(2);

    await keepIn(queryable, [note("stew")]);
    expect(collection.blobCount).toBe(2);
    expect(await textsOf(collection, texts)).toEqual(["salad", "soup"]);
  });

  it("gives under `rowsWhere` the rows selected among those of its members", async () => {
    const queryable = newQueryable();
    const [soup, salad, stew] = [note("soup"), note("salad"), note("stew")];
    await keepIn(queryable, [soup, salad, stew]);
    const collection = await collectionIn(queryable, [soup.link, salad.link]);

    expect(await textsOf(collection, texts.rowsWhere("text", "soup"))).toEqual(["soup"]);
    expect(await textsOf(collection, texts.rowsWhere("text", "stew"))).toEqual([]);
  });

  it("has a failure of the member that its rows throw on", async () => {
    const soup = note("soup");
    const refusing = indexOverObjects(heldObjectsOf(noteSchema), noteSchema, textSchema, () => {
      throw new Error("no row of soup");
    });
    const queryable = newQueryable();
    await keepIn(queryable, [soup]);
    const collection = await collectionIn(queryable, [soup.link]);
    expect(await failuresOf(collection, refusing)).toEqual([{ input: soup.link, error: "no row of soup" }]);
  });
});

test("sendableBlobs refuses the closure of a collection that lists a Record", async () => {
  const queryable = newQueryable();
  const soup = note("soup");
  await queryable.store.commit({ statements: [soup.link], blobs: [soup.bytes, ...noteSchema.blobs] });
  const record = recordOf(soup.link);
  const collection = collectionOf([record.link]);
  await keepIn(queryable, [collection]);

  const closure = await queryable.store.closure(collection.link);
  expect(() => [...sendableBlobs(closure.values())]).toThrow(`${record.link} is a Record, which is not sent`);
});
