import { decodeBundle } from "@estoc/bundle";
import { answerCalls, answerTo, type Channel } from "@estoc/channel";
import {
  AbsentBlob,
  Blob,
  Closure,
  DataObject,
  type DataOf,
  digestOf,
  encodeObject,
  type Link,
  ObjectValue,
  objectFitting,
  objectFormat,
  Reference,
  readObject,
  type SchemaObject,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import {
  ascending,
  committedBlobSchema,
  committedBlobs,
  heldBlobs,
  heldObjectSchema,
  NamedFunction,
  type Queryable,
  QueryableSnapshot,
  recordedStatements,
} from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { writtenObjectSchema, writtenObjectsOf } from "@estoc/task";
import { assert, describe, expect, expectTypeOf, it } from "vitest";
import { blobCall, pageCall } from "../src/calls.ts";
import {
  Client,
  heldLinkSchema,
  type ListDescription,
  listOf,
  type Page,
  Runtime,
  recordedStatementSchema,
} from "../src/index.ts";
import {
  appListing,
  channelEnds,
  clientOf,
  emptyQueryable,
  image,
  note,
  noteBlobs,
  noteSchema,
  queryableOfApp,
  queryableOfNote,
} from "./fixtures.ts";

const committedBlobsIn = (rows: readonly TaggedObject[]) =>
  rows.map((row) => new DataObject(row, committedBlobSchema).data);

const recordedStatementsIn = (rows: readonly TaggedObject[]) =>
  rows.map((row) => new DataObject(row, recordedStatementSchema).data);

const newestThenBy = (field: string) => [
  { field: "revision", isDescending: true },
  { field, isDescending: false },
];

function channelNoting(channel: Channel, sentMessages: Uint8Array[]): Channel {
  return {
    ...channel,
    send(message) {
      sentMessages.push(message);
      channel.send(message);
    },
  };
}

const listsByRows = (lists: readonly ListDescription[]) =>
  lists.map(({ name, rowSchema, order }) => ({ name, rows: rowSchema.link, order }));

const blobsByLink = (blobs: readonly Blob[]) => blobs.toSorted((one, other) => (one.link < other.link ? -1 : 1));
const noteBlobsByLink = blobsByLink(noteBlobs);

const linkPairsIn = (rows: readonly TaggedObject[]) =>
  rows.map((row) => new DataObject(row, heldLinkSchema).data).map(({ target, source }) => [target.link, source.link]);

const objectPairsIn = (rows: readonly TaggedObject[]) =>
  rows.map((row) => new DataObject(row, heldObjectSchema).data).map(({ schema, object }) => [schema.link, object.link]);

const sortedPairs = (pairs: [string, string][]) => [...pairs].sort();

function backendNoting(requestedLinks: Link<unknown>[]): BlobsBackend {
  return new (class extends BlobsBackend {
    override get(link: Link<unknown>) {
      requestedLinks.push(link);
      return super.get(link);
    }
  })(nodeDatabase());
}

/**
 * why: a reply asks the store whether it holds each blob that it links to, so what the store is asked for is
 * held against what the rows of the page link to, and the blobs that it does not hold are left out.
 */
async function heldBlobsNotLinkedBy(
  rows: readonly TaggedObject[],
  requestedLinks: readonly Link<unknown>[],
  queryable: Queryable,
): Promise<Link<unknown>[]> {
  const linked = new Set([schemaRoot.link, ...rows.flatMap(({ links }) => links)]);
  const unlinked = [...new Set(requestedLinks)].filter((link) => !linked.has(link));
  const blobs = await Promise.all(unlinked.map((link) => queryable.store.get(link)));
  return blobs.flatMap((blob) => (blob === undefined ? [] : [blob.link]));
}

describe("a client of a runtime", () => {
  it("reads a blob the store holds, and is refused a link that the store does not hold", async () => {
    const client = clientOf(await queryableOfNote());
    expect((await client.readBlob(note.link)).bytes).toEqual(note.bytes);
    expect(await client.readBlob(image.link)).toEqual(image);
    const absent = new Blob(new Uint8Array([1])).link;
    await expect(client.readBlob(absent)).rejects.toThrow(new AbsentBlob(absent).message);
  });

  it("is refused, as a blob, the schema that the rows of a list are written to, which the store does not hold", async () => {
    const client = clientOf(await queryableOfNote());
    await expect(client.readBlob(committedBlobSchema.link)).rejects.toThrow(
      new AbsentBlob(committedBlobSchema.link).message,
    );
  });

  it("is sent the rows of a page with the schema they are written to, and no blob that the store holds", async () => {
    const queryable = await queryableOfNote();
    const [near, far] = channelEnds();
    const sentReplies: Uint8Array[] = [];
    new Runtime(queryable, appListing()).serve(channelNoting(far, sentReplies));
    const { rows } = await new Client(near).page("Blobs", 0, 10);
    const attachedLinks = sentReplies.flatMap((reply) => Array.from(decodeBundle(reply).blobs(), ({ link }) => link));
    expect(attachedLinks).toEqual(expect.arrayContaining([committedBlobSchema.link, ...rows.map(({ link }) => link)]));
    const heldBlobs = await Promise.all(attachedLinks.map((link) => queryable.store.get(link)));
    expect(heldBlobs.filter((blob) => blob !== undefined)).toEqual([]);
  });

  it("reads, of the rows of a page that link to rows given of others, those rows as the runtime reads them", async () => {
    const list = listOf(committedBlobs.linkRows(), "Links to Blobs", [ascending("link")]);
    const queryable = await queryableOfNote();
    const committed = await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsOf(committedBlobs);
    const { rows } = await clientOf(queryable, appListing([list])).rowsOf(list, 0, 10);
    const linked = await Promise.all(
      rows.map(async (row) => new DataObject(await readObject(row.data.link), committedBlobSchema)),
    );
    const dataByLink = (objects: readonly DataObject[]) => new Map(objects.map(({ link, data }) => [link, data]));
    expect(linked).toHaveLength(noteBlobs.length);
    expect(dataByLink(linked)).toEqual(dataByLink(committed));
  });

  it("reads the rows of a page that are left joined, the row on the right where one holds the same and none where none does", async () => {
    const links = committedBlobs.linkRows();
    const heldLinks = heldBlobs.linkRows();
    const matched = listOf(
      committedBlobs.rowsLeftJoinedWhere(heldLinks, (sides) => [sides.same("blob", "link")]),
      "Matched",
      [ascending("left")],
    );
    const unmatched = listOf(
      links.rowsLeftJoinedWhere(links.rowsWhere("link", schemaRoot.link), (sides) => [sides.same("link", "link")]),
      "Unmatched",
      [ascending("left")],
    );
    const client = clientOf(await queryableOfNote(), appListing([matched, unmatched]));
    const matchedPage = await client.rowsOf(matched, 0, 10);
    expect(matchedPage.rows).toHaveLength(noteBlobs.length);
    for (const row of matchedPage.rows) {
      const { left, right } = row.data;
      assert.exists(right);
      const linkRow = new DataObject(await readObject(right), heldLinks.rowSchema);
      expect(linkRow.data.link.link).toBe(new DataObject(await readObject(left), committedBlobSchema).data.blob.link);
    }
    const unmatchedPage = await client.rowsOf(unmatched, 0, 10);
    expect(unmatchedPage.rows.map(({ data }) => data.right)).toEqual(noteBlobs.map(() => undefined));
  });

  it("sends, with a call that links to an object which it read of the store, none of that object", async () => {
    const [near, far] = channelEnds();
    const sentCalls: Uint8Array[] = [];
    new Runtime(await queryableOfNote(), appListing()).serve(far);
    const client = new Client(channelNoting(near, sentCalls));
    const bundle = decodeBundle(await client.bundleFileOf(await client.readObject(note.link)));
    expect(bundle.link).toBe(note.link);
    const bundleFileCallMessage = sentCalls.at(-1);
    assert.exists(bundleFileCallMessage);
    expect(decodeBundle(bundleFileCallMessage).get(note.link)).toBeUndefined();
  });

  it("reads a blob that is an object as one that reads its closure of the store", async () => {
    const readNote = await clientOf(await queryableOfNote()).readBlob(note.link);
    assert.instanceOf(readNote, TaggedObject);
    expect(await readNote.readLinkedBlob(image.link)).toEqual(image);
    expect([...(await Closure.readFrom(readNote)).blobs.keys()].sort()).toEqual(
      noteBlobs.map(({ link }) => link).sort(),
    );
  });

  it("lists Records, Blobs, Objects and Links, each by its rows and its order", async () => {
    const client = clientOf(await queryableOfNote());
    const ascendingBy = (...fields: readonly string[]) => fields.map((field) => ({ field, isDescending: false }));
    expect(listsByRows(await client.lists())).toEqual([
      { name: "Records", rows: recordedStatementSchema.link, order: newestThenBy("statement") },
      { name: "Blobs", rows: committedBlobSchema.link, order: newestThenBy("blob") },
      { name: "Objects", rows: heldObjectSchema.link, order: ascendingBy("schema", "object") },
      { name: "Links", rows: heldLinkSchema.link, order: ascendingBy("target", "source") },
    ]);
  });

  it("is given the schema that the rows of a list are written to, though the store does not hold it", async () => {
    const queryable = await queryableOfNote();
    const rowSchemas = [recordedStatementSchema, committedBlobSchema, heldObjectSchema, heldLinkSchema];
    const lists = await clientOf(queryable).lists();
    expect(lists.map(({ rowSchema }) => rowSchema.fields)).toEqual(rowSchemas.map(({ fields }) => fields));
    for (const rowSchema of rowSchemas) expect(await queryable.store.get(rowSchema.link)).toBeUndefined();
  });

  it("reads a page of Blobs as a row for each blob, those of the last commit first, with its revision, its size and the schema it names", async () => {
    const client = clientOf(await queryableOfNote());
    const page = await client.page("Blobs", 0, 10);
    expect(page).toMatchObject({ start: 0, rowCount: 4, revision: 1 });
    const schemaNamedBy = new Map<Blob, Reference<unknown>>([
      [note, Reference.fromBlob(noteSchema)],
      [noteSchema, Reference.fromBlob(schemaRoot)],
    ]);
    expect(committedBlobsIn(page.rows)).toEqual(
      noteBlobsByLink.map((blob) => {
        const schema = schemaNamedBy.get(blob);
        return { blob: Reference.fromBlob(blob), revision: 1, size: blob.bytes.length, ...(schema && { schema }) };
      }),
    );
  });

  it.each([
    ["from where it starts, up to its limit", 1, 2, 1, [1, 2]],
    ["up to the end of the list where its limit goes past", 3, 10, 3, [3]],
    ["up to the end of the list where it has no limit", 1, undefined, 1, [1, 2, 3]],
    ["counted from the end where its start is below zero", -2, 10, 2, [2, 3]],
    ["from the front where its start is further below zero than the list is long", -10, 2, 0, [0, 1]],
    ["of no rows at the end of the list where its start is past the end", 9, 2, 4, []],
    ["of no rows where its limit is below one", 1, -1, 1, []],
  ])("reads a page %s", async (_, start, limit, pageStart, blobs) => {
    const client = clientOf(await queryableOfNote());
    const page = await client.page("Blobs", start, limit);
    expect(page).toMatchObject({ start: pageStart, rowCount: 4, revision: 1 });
    expect(committedBlobsIn(page.rows).map(({ blob }) => blob.link)).toEqual(
      blobs.map((at) => noteBlobsByLink[at]?.link),
    );
  });

  it("reads a page with the blobs written since the one before", async () => {
    const queryable = await queryableOfNote();
    const client = clientOf(queryable);
    expect(await client.page("Blobs", 0, 1)).toMatchObject({ start: 0, revision: 1 });
    const later = encodeObject(noteSchema, { text: "written later" });
    await queryable.store.commit({ roots: [later] });
    const page = await client.page("Blobs", 0, 1);
    expect(page).toMatchObject({ start: 0, rowCount: 5, revision: 2 });
    expect(committedBlobsIn(page.rows)).toMatchObject([{ blob: Reference.fromBlob(later), revision: 2 }]);
  });

  it("reads a page at the revision of an earlier one as that page, whatever was written since", async () => {
    const queryable = await queryableOfNote();
    await queryable.store.commit(writtenObjectsOf([note], 1));
    const client = clientOf(queryable);
    const earlier = {
      blobs: await client.page("Blobs", 0, 2),
      records: await client.page("Records", 0, 1),
      links: await client.page("Links", 0, 10),
    };
    const { revision } = earlier.blobs;
    const later = encodeObject(noteSchema, { text: "written later", image: Reference.fromBlob(note) });
    await queryable.store.commit({ statements: [later] });
    expect(await client.page("Blobs", 0, 2, revision)).toEqual(earlier.blobs);
    expect(await client.page("Records", 0, 1, revision)).toEqual(earlier.records);
    expect(await client.page("Links", 0, 10, revision)).toEqual(earlier.links);
    expect(await client.page("Blobs", 0, 2)).not.toEqual(earlier.blobs);
    expect((await client.page("Records", 0, 1)).rowCount).toBe(earlier.records.rowCount + 1);
    expect((await client.page("Links", 0, 10)).rowCount).toBeGreaterThan(earlier.links.rowCount);
  });

  it("reads a page at a revision from where it starts, as it reads one of all the store holds", async () => {
    const queryable = emptyQueryable();
    const earlierBlobs = [noteSchema, schemaRoot];
    await queryable.store.commit({ roots: [noteSchema] });
    await queryable.store.commit({ roots: [note] });
    const client = clientOf(queryable);
    const page = await client.page("Blobs", -1, 1, 1);
    expect(page).toMatchObject({ start: 1, rowCount: 2, revision: 1 });
    expect(committedBlobsIn(page.rows).map(({ blob }) => blob.link)).toEqual([blobsByLink(earlierBlobs)[1]?.link]);
    const objectsBeforeNote = await client.page("Objects", 0, 10, 1);
    expect(objectsBeforeNote).toMatchObject({ rowCount: 1, revision: 1 });
  });

  it("fails a page at a revision past that of the store", async () => {
    const client = clientOf(await queryableOfNote());
    await expect(client.page("Blobs", 0, 10, 2)).rejects.toThrow("the store is at revision 1, and has no revision 2");
    await expect(client.objectsOf(noteSchema, 0, 10, 2)).rejects.toThrow(
      "the store is at revision 1, and has no revision 2",
    );
    await expect(client.schemas(0, 10, 2)).rejects.toThrow("the store is at revision 1, and has no revision 2");
    await expect(client.sourcesOf(image, 0, 10, 2)).rejects.toThrow(
      "the store is at revision 1, and has no revision 2",
    );
  });

  it("reads a page of Records as a row for each statement recorded, the last recorded first, with its schema and the revision of its Record", async () => {
    const queryable = await queryableOfNote();
    const first = writtenObjectsOf([note], 1);
    const second = writtenObjectsOf([image], 2);
    await queryable.store.commit(first);
    await queryable.store.commit(second);
    const client = clientOf(queryable);
    const page = await client.page("Records", 0, 10);
    expect(page).toMatchObject({ start: 0, rowCount: 2, revision: 3 });
    const rowsAt = (revision: number, statements: Iterable<TaggedObject> = []) =>
      Array.from(statements, (statement) => ({
        statement: Reference.fromBlob(statement),
        schema: Reference.fromBlob(writtenObjectSchema),
        revision,
      }));
    expect(recordedStatementsIn(page.rows)).toEqual([...rowsAt(3, second.statements), ...rowsAt(2, first.statements)]);
    expectTypeOf(recordedStatementsIn(page.rows))
      .items.toHaveProperty("statement")
      .toEqualTypeOf<Reference<TaggedObject>>();
  });

  it("reads a page of Records with a statement held before it was recorded at the revision of its Record", async () => {
    const queryable = await queryableOfNote();
    await queryable.store.commit({ statements: [note] });
    const client = clientOf(queryable);
    const page = await client.page("Records", 0, 10);
    expect(recordedStatementsIn(page.rows)).toEqual([
      { statement: Reference.fromBlob(note), schema: Reference.fromBlob(noteSchema), revision: 2 },
    ]);
  });

  it("reads a page of Records as they were at its revision, though a statement is recorded while it is read", async () => {
    let recordAfterReading: (() => Promise<unknown>) | undefined;
    const backend = new (class extends BlobsBackend {
      override async revision() {
        const revision = await super.revision();
        const record = recordAfterReading;
        recordAfterReading = undefined;
        await record?.();
        return revision;
      }
    })(nodeDatabase());
    const queryable = await queryableOfNote(backend);
    await queryable.store.commit(writtenObjectsOf([note], 1));
    const client = clientOf(queryable);
    const earlier = await client.page("Records", 0, 1);
    const later = writtenObjectsOf([image], 2);
    recordAfterReading = () => queryable.store.commit(later);
    expect(await client.page("Records", 0, 1)).toEqual(earlier);
    const page = await client.page("Records", 0, 1);
    expect(page).toMatchObject({ start: 0, rowCount: 2, revision: earlier.revision + 1 });
    expect(recordedStatementsIn(page.rows).map(({ statement }) => statement.link)).toEqual(
      later.statements.map(({ link }) => link),
    );
  });

  it("reads no blob of the store again for a page of Records or of Blobs once the records were listed, but those that its rows link to", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const queryable = await queryableOfNote(backendNoting(requestedLinks));
    await queryable.store.commit(writtenObjectsOf([note], 1));
    await queryable.store.commit(writtenObjectsOf([image], 2));
    const client = clientOf(queryable);
    await client.page("Records", 0, 10);
    requestedLinks.length = 0;
    const records = await client.page("Records", 0, 1);
    const blobs = await client.page("Blobs", 0, 1);
    const rows = [...records.rows, ...blobs.rows];
    expect(await heldBlobsNotLinkedBy(rows, [...requestedLinks], queryable)).toEqual([]);
  });

  it("reads a page of Objects as a row for each object, sorted by its type and then by the object", async () => {
    const page = await clientOf(await queryableOfNote()).page("Objects", 0, 10);
    expect(page).toMatchObject({ start: 0, rowCount: 2, revision: 1 });
    expect(objectPairsIn(page.rows)).toEqual(
      sortedPairs([
        [schemaRoot.link, noteSchema.link],
        [noteSchema.link, note.link],
      ]),
    );
  });

  it("reads a page of Links as a row for each blob an object links to, sorted by that blob and then by the object", async () => {
    const page = await clientOf(await queryableOfNote()).page("Links", 0, 10);
    expect(page).toMatchObject({ start: 0, rowCount: 3, revision: 1 });
    expect(linkPairsIn(page.rows)).toEqual(
      sortedPairs([
        [schemaRoot.link, noteSchema.link],
        [noteSchema.link, note.link],
        [image.link, note.link],
      ]),
    );
  });

  it("reads one row of Links for an object that links to a blob twice", async () => {
    const queryable = await queryableOfNote();
    const pairSchema = schema("Pair", { left: link(), right: link() });
    const target = Reference.fromBlob(image);
    const pair = encodeObject(pairSchema, { left: target, right: target });
    await queryable.store.commit({ roots: [pair] });
    const { rows } = await clientOf(queryable).page("Links", 0, 10);
    expect(linkPairsIn(rows).filter(([, source]) => source === pair.link)).toEqual(
      sortedPairs([
        [pairSchema.link, pair.link],
        [image.link, pair.link],
      ]),
    );
  });

  it("reads a page of a sorted list from where it starts, with the rows of the blobs written since the one before", async () => {
    const queryable = await queryableOfNote();
    const client = clientOf(queryable);
    expect(await client.page("Links", 1, 1)).toMatchObject({ start: 1, rowCount: 3, revision: 1 });
    const later = encodeObject(noteSchema, { text: "written later" });
    await queryable.store.commit({ roots: [later] });
    const page = await client.page("Links", -2, 1);
    expect(page).toMatchObject({ start: 2, rowCount: 4, revision: 2 });
    expect(page.rows).toHaveLength(1);
  });

  it("reads the objects held whose kind is the schema root, sorted as links are, and counts those alone", async () => {
    const queryable = await queryableOfNote();
    const otherSchema = schema("Other", {});
    await queryable.store.commit({ roots: [otherSchema] });
    const client = clientOf(queryable);
    const schemas = [otherSchema.link, noteSchema.link].sort();
    expect(await client.schemas(0, 10)).toEqual({ start: 0, linkCount: 2, revision: 2, links: schemas });
    expect(await client.schemas(1, 10)).toMatchObject({ start: 1, links: schemas.slice(1) });
    expect(await client.schemas(-1, 10)).toMatchObject({ start: 1, links: schemas.slice(1) });
    expect(await client.schemas(0, 1)).toMatchObject({ linkCount: 2, links: schemas.slice(0, 1) });
  });

  it("reads among the schemas an object of the schema root whose document is no schema", async () => {
    const queryable = await queryableOfNote();
    const float = { title: "Float", fields: { value: { type: "float" } } };
    const misfit = new TaggedObject(
      new Blob(objectFormat.encode(new ObjectValue(schemaRoot.link, float))),
      new Map([[schemaRoot.link, schemaRoot]]),
    );
    await queryable.store.commit({ roots: [misfit] });
    const client = clientOf(queryable);
    expect((await client.schemas(0, 10)).links).toEqual([misfit.link, noteSchema.link].sort());
  });

  it("reads the objects held that fit a schema, and leaves out those written to it that do not", async () => {
    const queryable = await queryableOfNote();
    const misfit = new TaggedObject(
      new Blob(objectFormat.encode(new ObjectValue(noteSchema.link, { text: 7 }))),
      new Map([noteSchema, schemaRoot].map((blob) => [blob.link, blob])),
    );
    await queryable.store.commit({ roots: [misfit] });
    expect(await clientOf(queryable).objectsOf(noteSchema, 0, 10)).toEqual({
      start: 0,
      linkCount: 1,
      revision: 2,
      links: [note.link],
    });
  });

  it("reads no object for a schema held that no object held fits", async () => {
    const queryable = await queryableOfNote();
    const unused = schema("Unused", {});
    await queryable.store.commit({ roots: [unused] });
    expect(await clientOf(queryable).objectsOf(unused, 0, 10)).toEqual({
      start: 0,
      linkCount: 0,
      revision: 2,
      links: [],
    });
  });

  it("reads no object for a schema that it holds and the store does not", async () => {
    const client = clientOf(await queryableOfNote());
    expect(await client.objectsOf(schema("Unused", {}), 0, 10)).toEqual({
      start: 0,
      linkCount: 0,
      revision: 1,
      links: [],
    });
  });

  it("reads what links to a blob, and nothing for a blob that nothing held links to", async () => {
    const client = clientOf(await queryableOfNote());
    expect(await client.sourcesOf(image, 0, 10)).toEqual({
      start: 0,
      linkCount: 1,
      revision: 1,
      links: [note.link],
    });
    expect(await client.sourcesOf(schemaRoot, 0, 10)).toMatchObject({ linkCount: 1, links: [noteSchema.link] });
    expect(await client.sourcesOf(note, 0, 10)).toEqual({ start: 0, linkCount: 0, revision: 1, links: [] });
  });

  it("reads what links to a blob from where the page starts, up to its limit", async () => {
    const queryable = await queryableOfNote();
    const later = encodeObject(noteSchema, { text: "written later", image: Reference.fromBlob(image) });
    await queryable.store.commit({ roots: [later] });
    const sources = [note.link, later.link].sort();
    expect(await clientOf(queryable).sourcesOf(image, 1, 1)).toEqual({
      start: 1,
      linkCount: 2,
      revision: 2,
      links: sources.slice(1),
    });
  });

  it("reads the objects of a schema, and what links to a blob, at the revision of an earlier page as that page", async () => {
    const queryable = await queryableOfNote();
    const client = clientOf(queryable);
    const objects = await client.objectsOf(noteSchema, 0, 10);
    const sources = await client.sourcesOf(image, 0, 10);
    const later = encodeObject(noteSchema, { text: "written later", image: Reference.fromBlob(image) });
    await queryable.store.commit({ roots: [later] });
    expect(await client.objectsOf(noteSchema, 0, 10, objects.revision)).toEqual(objects);
    expect(await client.sourcesOf(image, 0, 10, sources.revision)).toEqual(sources);
    expect(await client.objectsOf(noteSchema, 0, 10)).toMatchObject({ linkCount: 2, revision: 2 });
    expect(await client.sourcesOf(image, 0, 10)).toMatchObject({ linkCount: 2, revision: 2 });
  });

  it.each<[string, (client: Client) => Promise<Page>]>([
    ["a page of Objects", (client) => client.page("Objects", 0, 10)],
    ["a page of Links", (client) => client.page("Links", 0, 10)],
  ])(
    "reads from the store, for %s, the blobs written since the read before with their closures and those that its rows link to, and no others",
    async (_, read) => {
      const requestedLinks: Link<unknown>[] = [];
      const queryable = await queryableOfNote(backendNoting(requestedLinks));
      const client = clientOf(queryable);
      await read(client);
      const later = encodeObject(noteSchema, { text: "written later" });
      await queryable.store.commit({ roots: [later] });
      requestedLinks.length = 0;
      const page = await read(client);
      const requestedBlobs = [...requestedLinks];
      const { blobs: closureOfLater } = await Closure.readFrom(
        await (await queryable.store.snapshot()).readObject(later.link),
      );
      expect(requestedBlobs).toContain(later.link);
      const requestedOutsideClosure = requestedBlobs.filter((link) => !closureOfLater.has(link));
      expect(await heldBlobsNotLinkedBy(page.rows, requestedOutsideClosure, queryable)).toEqual([]);
      requestedLinks.length = 0;
      const pageAgain = await read(client);
      expect(await heldBlobsNotLinkedBy(pageAgain.rows, [...requestedLinks], queryable)).toEqual([]);
    },
  );

  it("fails a call with the reason the runtime gives", async () => {
    const client = clientOf(await queryableOfNote());
    await expect(client.page("Nothing", 0, 1)).rejects.toThrow("there is no list named Nothing");
  });

  it("is refused a blob that the runtime gives for a link that does not name it", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [answerTo(blobCall, async () => ({ bytes: image.bytes }))]);
    await expect(new Client(near).readBlob(note.link)).rejects.toThrow(
      `the blob given for ${note.link} is another blob`,
    );
  });

  it("reads of the store a row that a page links to and does not attach", async () => {
    const [near, far] = channelEnds();
    const rows = [Reference.fromBlob(note)];
    answerCalls(far, [
      answerTo(pageCall, async () => ({ start: 0, rowCount: 1, revision: 1, rows })),
      answerTo(blobCall, async ({ data: { digest } }) => {
        expect(digest).toEqual(digestOf(note.link));
        return { bytes: note.bytes };
      }),
    ]);
    expect((await new Client(near).page("Notes", 0)).rows.map(({ link }) => link)).toEqual([note.link]);
  });
});

const functionOverNotes = <F extends SchemaObject>(
  rowSchema: F,
  label: string,
  rows: (note: DataObject<typeof noteSchema>) => Iterable<NoInfer<DataOf<F>>>,
): NamedFunction<F> =>
  new NamedFunction(crypto.randomUUID(), label, rowSchema, async function* (object) {
    const note = objectFitting(object, noteSchema);
    if (note !== undefined) yield* rows(note);
  });

describe("a client of a runtime that is given the list of an index", () => {
  const notedTextSchema = schema("Noted Text", { text: string(), note: link() });
  const notedTextsOfNote = functionOverNotes(notedTextSchema, "noted texts", (noted) => {
    if (noted.data.text === "unreadable") throw new Error("the index does not read this note");
    return [{ text: noted.data.text, note: Reference.fromBlob(noted) }];
  });
  const notedTexts = recordedStatements.rowsOfFunction(notedTextsOfNote);
  const notesList = listOf(notedTexts, "Notes by text", [ascending("text")]);
  const notesApp = appListing([notesList], [], [notedTextsOfNote]);

  async function queryableRecording(...texts: readonly string[]): Promise<Queryable> {
    const queryable = queryableOfApp(notesApp);
    await recordNotes(queryable, ...texts);
    return queryable;
  }

  async function recordNotes(queryable: Queryable, ...texts: readonly string[]): Promise<void> {
    const notes = texts.map((text) => encodeObject(noteSchema, { text }));
    await queryable.store.commit({
      statements: notes,
    });
  }

  const revisionOf = async (queryable: Queryable): Promise<number> => (await queryable.store.snapshot()).revision;

  const textsIn = (rows: readonly TaggedObject[]) => rows.map((row) => new DataObject(row, notedTextSchema).data.text);

  it("lists it where the app does, by the name it is given, the schema of the index and the order of the list", async () => {
    const lists = await clientOf(await queryableRecording(), notesApp).lists();
    expect(lists.map(({ name }) => name)).toEqual(["Records", "Blobs", "Objects", "Links", "Notes by text"]);
    expect(listsByRows(lists).at(-1)).toEqual({
      name: "Notes by text",
      rows: notedTextSchema.link,
      order: [{ field: "text", isDescending: false }],
    });
  });

  it("is given the schema that the rows of the index are written to, though the store does not hold it", async () => {
    const queryable = await queryableRecording("a");
    expect(await queryable.store.get(notedTextSchema.link)).toBeUndefined();
    const lists = await clientOf(queryable, notesApp).lists();
    expect(lists.at(-1)?.rowSchema.fields).toEqual(notedTextSchema.fields);
  });

  it("reads a page of it as the rows of the index, in the order of the list", async () => {
    const queryable = await queryableRecording("b", "c", "a");
    const client = clientOf(queryable, notesApp);
    const revision = await revisionOf(queryable);
    const page = await client.page("Notes by text", 0, 10);
    expect(page).toMatchObject({ start: 0, rowCount: 3, revision });
    expect(textsIn(page.rows)).toEqual(["a", "b", "c"]);
    const lastPage = await client.page("Notes by text", -2, 1);
    expect(lastPage).toMatchObject({ start: 1, rowCount: 3, revision });
    expect(textsIn(lastPage.rows)).toEqual(["b"]);
  });

  it("reads the rows of the list it is given as objects of the schema of the list, with the start, the row count and the revision of their page", async () => {
    const queryable = await queryableRecording("b", "c", "a");
    const client = clientOf(queryable, notesApp);
    const page = await client.rowsOf(notesList, -2, 2);
    expect(page).toMatchObject({ start: 1, rowCount: 3, revision: await revisionOf(queryable) });
    expect(page.rows.map(({ schema, data }) => [schema.link, data.text])).toEqual([
      [notedTextSchema.link, "b"],
      [notedTextSchema.link, "c"],
    ]);
    expect(await client.rowsOf(notesList, -2, 2, page.revision)).toEqual(page);
  });

  it("reads a page of it with the rows of what was recorded since the one before", async () => {
    const queryable = await queryableRecording("b");
    const client = clientOf(queryable, notesApp);
    expect(textsIn((await client.page("Notes by text", 0, 10)).rows)).toEqual(["b"]);
    await recordNotes(queryable, "a");
    const page = await client.page("Notes by text", 0, 10);
    expect(page).toMatchObject({ rowCount: 2, revision: await revisionOf(queryable) });
    expect(textsIn(page.rows)).toEqual(["a", "b"]);
  });

  it("reads a page of it at the revision of an earlier one as that page, though a row was recorded before its rows since", async () => {
    const queryable = await queryableRecording("b", "c");
    const client = clientOf(queryable, notesApp);
    const earlier = await client.page("Notes by text", 1, 1);
    expect(textsIn(earlier.rows)).toEqual(["c"]);
    await recordNotes(queryable, "a");
    expect(textsIn((await client.page("Notes by text", 1, 1)).rows)).toEqual(["b"]);
    expect(await client.page("Notes by text", 1, 1, earlier.revision)).toEqual(earlier);
  });

  it("reads a page of it without the rows of what the index fails on", async () => {
    const client = clientOf(await queryableRecording("b", "unreadable", "a"), notesApp);
    const page = await client.page("Notes by text", 0, 10);
    expect(page).toMatchObject({ start: 0, rowCount: 2 });
    expect(textsIn(page.rows)).toEqual(["a", "b"]);
  });

  it("reads a page of it without working out again the rows of the index that were read of the store before", async () => {
    let readCount = 0;
    const countedTextsOfNote = functionOverNotes(notedTextSchema, "counted texts", (noted) => {
      readCount += 1;
      return [{ text: noted.data.text, note: Reference.fromBlob(noted) }];
    });
    const countedTexts = recordedStatements.rowsOfFunction(countedTextsOfNote);
    const countedTextsApp = appListing(
      [listOf(countedTexts, "Counted texts", [ascending("text")])],
      [],
      [countedTextsOfNote],
    );
    const queryable = queryableOfApp(countedTextsApp);
    await recordNotes(queryable, "a");
    const texts: string[] = [];
    for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsOf(
      countedTexts,
    ))
      texts.push(data.text);
    expect(texts).toEqual(["a"]);
    const page = await clientOf(queryable, countedTextsApp).page("Counted texts", 0, 1);
    expect(textsIn(page.rows)).toEqual(["a"]);
    expect(readCount).toBe(1);
  });
});

describe("a runtime", () => {
  it("is not made with two lists of one name", async () => {
    const texts = recordedStatements
      .rowsOf(noteSchema)
      .rowsTaking(schema("Text", { text: string() }), (taking) => [taking.field("text", "text")]);
    const queryable = await queryableOfNote();
    const lists = [listOf(texts, "Notes", [ascending("text")]), listOf(texts, "Notes", [ascending("text")])];
    expect(() => new Runtime(queryable, appListing(lists))).toThrow("two lists are named Notes");
  });
});
