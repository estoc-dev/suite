import { setImmediate } from "node:timers/promises";
import { decodeBundle } from "@estoc/bundle";
import { answerCalls, answerTo, type Channel } from "@estoc/channel";
import {
  AbsentBlob,
  type Blob,
  Closure,
  DataObject,
  type DataWithTargetsOf,
  DecodedObject,
  decodeBlob,
  emptyScope,
  encodeObject,
  type Link,
  LinkValue,
  ObjectValue,
  objectFitting,
  objectFormat,
  type SchemaObject,
  schemaRoot,
  setOf,
  TaggedObject,
} from "@estoc/object";
import {
  ascending,
  descending,
  heldBlobSchema,
  heldBlobs,
  heldObjectSchema,
  NamedFunction,
  type Queryable,
  QueryableSnapshot,
  roots,
} from "@estoc/query";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { writtenObjectSchema, writtenObjectsOf } from "@estoc/task";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import {
  actionSchema,
  actionsCall,
  actionTargetSchema,
  blobsCall,
  listSchema,
  listsCall,
  orderingFieldSchema,
} from "../src/calls.ts";
import {
  Client,
  heldLinkSchema,
  type ListDescription,
  listOf,
  type Page,
  type PagedSnapshot,
  Runtime,
} from "../src/index.ts";
import {
  appListing,
  backendFailingFirstRead,
  channelEnds,
  clientOf,
  emptyQueryable,
  image,
  note,
  noteBlobs,
  noteSchema,
  queryableOfApp,
  queryableOfNote,
  readHeadName,
  snapshotOf,
} from "./fixtures.ts";

const heldBlobsIn = (rows: readonly TaggedObject[]) => rows.map((row) => new DataObject(row, heldBlobSchema).data);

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
  })(nodeMemoryDatabase());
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
    const absent = decodeBlob(new Uint8Array([1])).link;
    await expect(client.readBlob(absent)).rejects.toThrow(new AbsentBlob(absent).message);
  });

  it("is refused, as a blob, the schema that the rows of a list are written to, which the store does not hold", async () => {
    const client = clientOf(await queryableOfNote());
    await expect(client.readBlob(heldBlobSchema.link)).rejects.toThrow(new AbsentBlob(heldBlobSchema.link).message);
  });

  it("is sent, for a page, replies that attach its rows and the schema they are written to, and no blob that the store holds", async () => {
    const queryable = await queryableOfNote();
    const [near, far] = channelEnds();
    const sentReplies: Uint8Array[] = [];
    (await Runtime.open(queryable, appListing())).serve(channelNoting(far, sentReplies));
    const { rows } = await (await new Client(near).snapshot()).page("Blobs", 0, 10);
    const attachedLinks = sentReplies.flatMap((reply) => decodeBundle(reply).blobs.map(({ link }) => link));
    expect(attachedLinks).toEqual(expect.arrayContaining([heldBlobSchema.link, ...rows.map(({ link }) => link)]));
    const heldBlobs = await Promise.all(attachedLinks.map((link) => queryable.store.get(link)));
    expect(heldBlobs.filter((blob) => blob !== undefined)).toEqual([]);
  });

  it("reads, of the rows of a page that link to rows given of others, those rows as the runtime reads them", async () => {
    const blobRows = heldBlobs.blobRows();
    const list = listOf(blobRows.linkRows(), "Links to Blobs", [ascending("link")]);
    const queryable = await queryableOfNote();
    const storeRows = await readRows(new QueryableSnapshot(queryable, await queryable.store.readHead()), blobRows);
    const { rows } = await (await snapshotOf(queryable, appListing([list]))).pageOf(list, 0, 10);
    const linkedRows = await Promise.all(
      rows.map(async (row) => new DataObject(await row.readLinkedObject(row.data.link.link), heldBlobSchema)),
    );
    const dataByLink = (objects: readonly DataObject[]) => new Map(objects.map(({ link, data }) => [link, data]));
    expect(linkedRows).toHaveLength(noteBlobs.length);
    expect(dataByLink(linkedRows)).toEqual(dataByLink(storeRows));
  });

  it("reads the rows of a page that are left joined, the row on the right where one holds the same and none where none does", async () => {
    const blobRows = heldBlobs.blobRows();
    const links = blobRows.linkRows();
    const heldLinks = heldBlobs.linkRows();
    const matched = listOf(
      blobRows.rowsLeftJoinedWhere(heldLinks, (sides) => [sides.same("blob", "link")]),
      "Matched",
      [ascending("left")],
    );
    const unmatched = listOf(
      links.rowsLeftJoinedWhere(links.rowsWhere("link", schemaRoot.link), (sides) => [sides.same("link", "link")]),
      "Unmatched",
      [ascending("left")],
    );
    const snapshot = await snapshotOf(await queryableOfNote(), appListing([matched, unmatched]));
    const matchedPage = await snapshot.pageOf(matched, 0, 10);
    expect(matchedPage.rows).toHaveLength(noteBlobs.length);
    for (const row of matchedPage.rows) {
      const { left, right } = row.data;
      assert.exists(right);
      const linkRow = new DataObject(await row.readLinkedObject(right.link), heldLinks.rowSchema);
      expect(linkRow.data.link.link).toBe(
        new DataObject(await row.readLinkedObject(left.link), heldBlobSchema).data.blob.link,
      );
    }
    const unmatchedPage = await snapshot.pageOf(unmatched, 0, 10);
    expect(unmatchedPage.rows.map(({ data }) => data.right)).toEqual(noteBlobs.map(() => undefined));
  });

  it("sends, with a call that links to an object which it read of the store, none of that object", async () => {
    const [near, far] = channelEnds();
    const sentCalls: Uint8Array[] = [];
    (await Runtime.open(await queryableOfNote(), appListing())).serve(far);
    const client = new Client(channelNoting(near, sentCalls));
    const bundle = decodeBundle(await client.bundleFileOf(await client.readObject(note.link)));
    expect(bundle.root.link).toBe(note.link);
    const bundleFileCallMessage = sentCalls.at(-1);
    assert.exists(bundleFileCallMessage);
    expect(decodeBundle(bundleFileCallMessage).blobs.map(({ link }) => link)).not.toContain(note.link);
  });

  it.each(["readBlob", "readObject"] as const)(
    "gives by %s an object which reads what it links to and its closure of the store",
    async (method) => {
      const client = clientOf(await queryableOfNote());
      const readNote = await client[method](note.link);
      assert.instanceOf(readNote, TaggedObject);
      expect(await readNote.readLinkedBlob(image.link)).toEqual(image);
      expect([...(await Closure.readFrom(readNote)).blobs.keys()].sort()).toEqual(
        noteBlobs.map(({ link }) => link).sort(),
      );
    },
  );

  it("lists Roots, Blobs, Objects and Links, each by its rows and its order", async () => {
    const client = clientOf(await queryableOfNote());
    const ascendingBy = (...fields: readonly string[]) => fields.map((field) => ({ field, isDescending: false }));
    expect(listsByRows(await client.lists())).toEqual([
      { name: "Roots", rows: heldObjectSchema.link, order: ascendingBy("schema", "object") },
      { name: "Blobs", rows: heldBlobSchema.link, order: ascendingBy("blob") },
      { name: "Objects", rows: heldObjectSchema.link, order: ascendingBy("schema", "object") },
      { name: "Links", rows: heldLinkSchema.link, order: ascendingBy("target", "source") },
    ]);
  });

  it("is given the schema that the rows of a list are written to, though the store does not hold it", async () => {
    const queryable = await queryableOfNote();
    const rowSchemas = [heldObjectSchema, heldBlobSchema, heldObjectSchema, heldLinkSchema];
    const lists = await clientOf(queryable).lists();
    expect(lists.map(({ rowSchema }) => rowSchema.fields)).toEqual(rowSchemas.map(({ fields }) => fields));
    for (const rowSchema of rowSchemas) expect(await queryable.store.get(rowSchema.link)).toBeUndefined();
  });

  it("reads a page of Blobs as a row for each blob, sorted by the blob, with its size and the schema it names", async () => {
    const snapshot = await snapshotOf(await queryableOfNote());
    const page = await snapshot.page("Blobs", 0, 10);
    expect(page).toMatchObject({ start: 0, rowCount: 4 });
    const schemaNamedBy = new Map<Blob, LinkValue>([
      [note, new LinkValue(noteSchema.link)],
      [noteSchema, new LinkValue(schemaRoot.link)],
    ]);
    expect(heldBlobsIn(page.rows)).toEqual(
      noteBlobsByLink.map((blob) => {
        const schema = schemaNamedBy.get(blob);
        return { blob: new LinkValue(blob.link), size: blob.bytes.length, ...(schema && { schema }) };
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
    const snapshot = await snapshotOf(await queryableOfNote());
    const page = await snapshot.page("Blobs", start, limit);
    expect(page).toMatchObject({ start: pageStart, rowCount: 4 });
    expect(heldBlobsIn(page.rows).map(({ blob }) => blob.link)).toEqual(blobs.map((at) => noteBlobsByLink[at]?.link));
  });

  it("gives a snapshot of the name that the head of the store has, with the blobs written since the one before", async () => {
    const queryable = await queryableOfNote();
    const client = clientOf(queryable);
    const earlierName = await readHeadName(queryable);
    expect((await client.snapshot()).name).toBe(earlierName);
    const later = encodeObject(noteSchema, { text: "written later" });
    await queryable.store.commit({ roots: [later], at: 0 });
    const snapshot = await client.snapshot();
    expect(snapshot.name).not.toBe(earlierName);
    expect(snapshot.name).toBe(await readHeadName(queryable));
    const page = await snapshot.page("Blobs", 0, 10);
    expect(page).toMatchObject({ start: 0, rowCount: 5 });
    expect(heldBlobsIn(page.rows).map(({ blob }) => blob.link)).toEqual(
      blobsByLink([...noteBlobs, later]).map(({ link }) => link),
    );
  });

  it("reads each page of a snapshot as the store was at the head that it names, whatever was written since", async () => {
    const queryable = await queryableOfNote();
    await queryable.store.commit({ roots: writtenObjectsOf([note], 1), at: 0 });
    const client = clientOf(queryable);
    const readPages = async (snapshot: PagedSnapshot) => ({
      blobs: await snapshot.page("Blobs", 0, 20),
      roots: await snapshot.page("Roots", 0, 10),
      links: await snapshot.page("Links", 0, 10),
      objects: await snapshot.objectsOf(noteSchema, 0, 10),
      sources: await snapshot.sourcesOf(image, 0, 10),
      schemas: await snapshot.schemas(0, 10),
    });
    const snapshot = await client.snapshot();
    const earlier = await readPages(snapshot);
    const otherSchema = schema("Other", { image: link() });
    const later = encodeObject(noteSchema, { text: "written later", image });
    const other = encodeObject(otherSchema, { image });
    await queryable.store.commit({ roots: [later, other], at: 0 });
    expect(await readPages(snapshot)).toEqual(earlier);
    expect(await readPages(client.snapshotNamed(snapshot.name))).toEqual(earlier);
    const latest = await readPages(await client.snapshot());
    expect(latest.blobs.rowCount).toBe(earlier.blobs.rowCount + 3);
    expect(latest.roots.rowCount).toBe(earlier.roots.rowCount + 2);
    expect(latest.links.rowCount).toBeGreaterThan(earlier.links.rowCount);
    expect(latest.objects.linkCount).toBe(earlier.objects.linkCount + 1);
    expect(latest.sources.linkCount).toBe(earlier.sources.linkCount + 2);
    expect(latest.schemas.linkCount).toBeGreaterThan(earlier.schemas.linkCount);
  });

  it("reads a page of a snapshot that names an earlier head from where it starts, as it reads one of all the store holds", async () => {
    const queryable = emptyQueryable();
    const earlierBlobs = [noteSchema, schemaRoot];
    await queryable.store.commit({ roots: [noteSchema], at: 0 });
    const earlierName = await readHeadName(queryable);
    await queryable.store.commit({ roots: [note], at: 0 });
    const snapshot = clientOf(queryable).snapshotNamed(earlierName);
    const page = await snapshot.page("Blobs", -1, 1);
    expect(page).toMatchObject({ start: 1, rowCount: 2 });
    expect(heldBlobsIn(page.rows).map(({ blob }) => blob.link)).toEqual([blobsByLink(earlierBlobs)[1]?.link]);
    expect(await snapshot.page("Objects", 0, 10)).toMatchObject({ rowCount: 1 });
  });

  it("is refused each page of a snapshot that names no head that the store had", async () => {
    const snapshot = clientOf(await queryableOfNote()).snapshotNamed(note.link);
    const reason = `the store was at no collection named ${note.link}`;
    await expect(snapshot.page("Blobs", 0, 10)).rejects.toThrow(reason);
    await expect(snapshot.objectsOf(noteSchema, 0, 10)).rejects.toThrow(reason);
    await expect(snapshot.schemas(0, 10)).rejects.toThrow(reason);
    await expect(snapshot.sourcesOf(image, 0, 10)).rejects.toThrow(reason);
  });

  it("reads a page of Roots as a row for each root of the store, sorted by its type and then by the root", async () => {
    const queryable = await queryableOfNote();
    const writtenObjects = [...writtenObjectsOf([note], 1), ...writtenObjectsOf([image], 2)];
    const later = encodeObject(noteSchema, { text: "written later" });
    await queryable.store.commit({ roots: writtenObjects, at: 0 });
    await queryable.store.commit({ roots: [later], at: 0 });
    const page = await (await snapshotOf(queryable)).page("Roots", 0, 10);
    expect(page).toMatchObject({ start: 0, rowCount: 4 });
    expect(objectPairsIn(page.rows)).toEqual(
      sortedPairs([
        ...writtenObjects.map(({ link }): [string, string] => [writtenObjectSchema.link, link]),
        [noteSchema.link, note.link],
        [noteSchema.link, later.link],
      ]),
    );
  });

  it("reads a page of Roots with an object that the store held before only once it is a root", async () => {
    const queryable = emptyQueryable();
    const [writtenObject] = writtenObjectsOf([note], 1);
    assert.exists(writtenObject);
    await queryable.store.commit({ roots: [writtenObject], at: 0 });
    const earlierName = await readHeadName(queryable);
    await queryable.store.commit({ roots: [note], at: 0 });
    const client = clientOf(queryable);
    const earlier = await client.snapshotNamed(earlierName).page("Roots", 0, 10);
    expect(objectPairsIn(earlier.rows)).toEqual([[writtenObjectSchema.link, writtenObject.link]]);
    const page = await (await client.snapshot()).page("Roots", 0, 10);
    expect(objectPairsIn(page.rows)).toEqual(
      sortedPairs([
        [writtenObjectSchema.link, writtenObject.link],
        [noteSchema.link, note.link],
      ]),
    );
  });

  it("reads a page of a snapshot as the store was at the head that it names, though a statement is recorded while it is read", async () => {
    let recordAfterReading: (() => Promise<unknown>) | undefined;
    const store = new (class extends Store {
      override async snapshotNamed(name: Link<unknown>) {
        const snapshot = await super.snapshotNamed(name);
        const record = recordAfterReading;
        recordAfterReading = undefined;
        await record?.();
        return snapshot;
      }
    })(new BlobsBackend(nodeMemoryDatabase()));
    const queryable = await queryableOfNote(store);
    const earlierStatements = writtenObjectsOf([note], 1);
    await queryable.store.commit({ roots: earlierStatements, at: 0 });
    const client = clientOf(queryable);
    const snapshot = await client.snapshot();
    const earlier = await snapshot.page("Roots", 0, 10);
    const laterStatements = writtenObjectsOf([image], 2);
    recordAfterReading = () => queryable.store.commit({ roots: laterStatements, at: 0 });
    expect(await snapshot.page("Roots", 0, 10)).toEqual(earlier);
    const laterSnapshot = await client.snapshot();
    expect(laterSnapshot.name).not.toBe(snapshot.name);
    const page = await laterSnapshot.page("Roots", 0, 10);
    expect(page).toMatchObject({ start: 0, rowCount: 3 });
    expect(objectPairsIn(page.rows)).toEqual(
      sortedPairs([
        [noteSchema.link, note.link],
        ...[...earlierStatements, ...laterStatements].map(({ link }): [string, string] => [
          writtenObjectSchema.link,
          link,
        ]),
      ]),
    );
  });

  it("reads no blob of the store again for a page of Roots or of Blobs once each was listed, but those that its rows link to", async () => {
    const requestedLinks: Link<unknown>[] = [];
    const queryable = await queryableOfNote(new Store(backendNoting(requestedLinks)));
    await queryable.store.commit({ roots: writtenObjectsOf([note], 1), at: 0 });
    await queryable.store.commit({ roots: writtenObjectsOf([image], 2), at: 0 });
    const snapshot = await snapshotOf(queryable);
    await snapshot.page("Roots", 0, 10);
    await snapshot.page("Blobs", 0, 10);
    requestedLinks.length = 0;
    const rootPage = await snapshot.page("Roots", 0, 1);
    const blobPage = await snapshot.page("Blobs", 0, 1);
    const rows = [...rootPage.rows, ...blobPage.rows];
    expect(await heldBlobsNotLinkedBy(rows, [...requestedLinks], queryable)).toEqual([]);
  });

  it("reads a page of Objects as a row for each object, sorted by its type and then by the object", async () => {
    const page = await (await snapshotOf(await queryableOfNote())).page("Objects", 0, 10);
    expect(page).toMatchObject({ start: 0, rowCount: 2 });
    expect(objectPairsIn(page.rows)).toEqual(
      sortedPairs([
        [schemaRoot.link, noteSchema.link],
        [noteSchema.link, note.link],
      ]),
    );
  });

  it("reads a page of Links as a row for each blob an object links to, sorted by that blob and then by the object", async () => {
    const page = await (await snapshotOf(await queryableOfNote())).page("Links", 0, 10);
    expect(page).toMatchObject({ start: 0, rowCount: 3 });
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
    const pair = encodeObject(pairSchema, { left: image, right: image });
    await queryable.store.commit({ roots: [pair], at: 0 });
    const { rows } = await (await snapshotOf(queryable)).page("Links", 0, 10);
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
    expect(await (await client.snapshot()).page("Links", 1, 1)).toMatchObject({ start: 1, rowCount: 3 });
    const later = encodeObject(noteSchema, { text: "written later" });
    await queryable.store.commit({ roots: [later], at: 0 });
    const page = await (await client.snapshot()).page("Links", -2, 1);
    expect(page).toMatchObject({ start: 2, rowCount: 4 });
    expect(page.rows).toHaveLength(1);
  });

  it("reads the objects held whose kind is the schema root, sorted as links are, and counts those alone", async () => {
    const queryable = await queryableOfNote();
    const otherSchema = schema("Other", {});
    await queryable.store.commit({ roots: [otherSchema], at: 0 });
    const snapshot = await snapshotOf(queryable);
    const schemas = [otherSchema.link, noteSchema.link].sort();
    expect(await snapshot.schemas(0, 10)).toEqual({ start: 0, linkCount: 2, links: schemas });
    expect(await snapshot.schemas(1, 10)).toMatchObject({ start: 1, links: schemas.slice(1) });
    expect(await snapshot.schemas(-1, 10)).toMatchObject({ start: 1, links: schemas.slice(1) });
    expect(await snapshot.schemas(0, 1)).toMatchObject({ linkCount: 2, links: schemas.slice(0, 1) });
  });

  it("reads among the schemas an object of the schema root whose document is no schema", async () => {
    const queryable = await queryableOfNote();
    const float = { title: "Float", fields: { value: { type: "float" } } };
    const misfit = new TaggedObject(
      new DecodedObject(objectFormat.encode(new ObjectValue(schemaRoot.link, float))),
      await emptyScope.readExtended([schemaRoot]),
    );
    await queryable.store.commit({ roots: [misfit], at: 0 });
    const snapshot = await snapshotOf(queryable);
    expect((await snapshot.schemas(0, 10)).links).toEqual([misfit.link, noteSchema.link].sort());
  });

  it("reads the objects held that fit a schema, and leaves out those written to it that do not", async () => {
    const queryable = await queryableOfNote();
    const misfit = new TaggedObject(
      new DecodedObject(objectFormat.encode(new ObjectValue(noteSchema.link, { text: 7 }))),
      await emptyScope.readExtended([noteSchema, schemaRoot]),
    );
    await queryable.store.commit({ roots: [misfit], at: 0 });
    const snapshot = await snapshotOf(queryable);
    expect(await snapshot.objectsOf(noteSchema, 0, 10)).toEqual({ start: 0, linkCount: 1, links: [note.link] });
  });

  it("reads no object for a schema held that no object held fits", async () => {
    const queryable = await queryableOfNote();
    const unused = schema("Unused", {});
    await queryable.store.commit({ roots: [unused], at: 0 });
    const snapshot = await snapshotOf(queryable);
    expect(await snapshot.objectsOf(unused, 0, 10)).toEqual({ start: 0, linkCount: 0, links: [] });
  });

  it("reads no object for a schema that it holds and the store does not", async () => {
    const snapshot = await snapshotOf(await queryableOfNote());
    expect(await snapshot.objectsOf(schema("Unused", {}), 0, 10)).toEqual({ start: 0, linkCount: 0, links: [] });
  });

  it("reads what links to a blob, and nothing for a blob that nothing held links to", async () => {
    const snapshot = await snapshotOf(await queryableOfNote());
    expect(await snapshot.sourcesOf(image, 0, 10)).toEqual({ start: 0, linkCount: 1, links: [note.link] });
    expect(await snapshot.sourcesOf(schemaRoot, 0, 10)).toMatchObject({ linkCount: 1, links: [noteSchema.link] });
    expect(await snapshot.sourcesOf(note, 0, 10)).toEqual({ start: 0, linkCount: 0, links: [] });
  });

  it("reads what links to a blob from where the page starts, up to its limit", async () => {
    const queryable = await queryableOfNote();
    const later = encodeObject(noteSchema, { text: "written later", image });
    await queryable.store.commit({ roots: [later], at: 0 });
    const sources = [note.link, later.link].sort();
    const snapshot = await snapshotOf(queryable);
    expect(await snapshot.sourcesOf(image, 1, 1)).toEqual({ start: 1, linkCount: 2, links: sources.slice(1) });
  });

  it.each<[string, (snapshot: PagedSnapshot) => Promise<Page>]>([
    ["a page of Objects", (snapshot) => snapshot.page("Objects", 0, 10)],
    ["a page of Links", (snapshot) => snapshot.page("Links", 0, 10)],
  ])(
    "reads from the store, for %s, the blobs written since the read before with their closures and those that its rows link to, and no others",
    async (_, read) => {
      const requestedLinks: Link<unknown>[] = [];
      const queryable = await queryableOfNote(new Store(backendNoting(requestedLinks)));
      const client = clientOf(queryable);
      await read(await client.snapshot());
      const later = encodeObject(noteSchema, { text: "written later" });
      await queryable.store.commit({ roots: [later], at: 0 });
      requestedLinks.length = 0;
      const page = await read(await client.snapshot());
      const requestedBlobs = [...requestedLinks];
      const { blobs: closureOfLater } = await Closure.readFrom(later);
      expect(requestedBlobs).toContain(later.link);
      const requestedOutsideClosure = requestedBlobs.filter((link) => !closureOfLater.has(link));
      expect(await heldBlobsNotLinkedBy(page.rows, requestedOutsideClosure, queryable)).toEqual([]);
      requestedLinks.length = 0;
      const pageAgain = await read(await client.snapshot());
      expect(await heldBlobsNotLinkedBy(pageAgain.rows, [...requestedLinks], queryable)).toEqual([]);
    },
  );

  it("fails a call with the reason the runtime gives", async () => {
    const snapshot = await snapshotOf(await queryableOfNote());
    await expect(snapshot.page("Nothing", 0, 1)).rejects.toThrow("there is no list named Nothing");
  });

  it("is given no blob for a link where the runtime answers with a blob that the link does not name", async () => {
    const [near, far] = channelEnds();
    answerCalls(far, [answerTo(blobsCall, async () => ({ blobs: setOf([image.bytes]) }))]);
    await expect(new Client(near).readBlob(note.link)).rejects.toThrow(new AbsentBlob(note.link).message);
  });

  it("reads a blob of a store that holds the schema of what the call for blobs gives", async () => {
    const queryable = await queryableOfNote();
    await queryable.store.commit({ roots: [blobsCall.result], at: 0 });
    expect((await clientOf(queryable).readBlob(note.link)).bytes).toEqual(note.bytes);
  });

  it("reads a blob the store holds that is asked for together with one it does not hold", async () => {
    const client = clientOf(await queryableOfNote());
    const absentLink = decodeBlob(new Uint8Array([1])).link;
    const blobs = await Promise.all([client.get(absentLink), client.get(note.link)]);
    expect(blobs.map((blob) => blob?.bytes)).toEqual([undefined, note.bytes]);
  });

  it.each([1, 20])(
    "reads the %i rows of a page that the store holds by one call for the page, one that finds what its reply leaves out and one for their blobs",
    async (noteCount) => {
      const notes = listOf(heldBlobs.rowsOf(noteSchema), "Notes", [descending("text")]);
      const notesByText = Array.from({ length: noteCount }, (_, index) =>
        encodeObject(noteSchema, { text: `note ${String(index).padStart(2, "0")}` }),
      );
      const queryable = emptyQueryable();
      await queryable.store.commit({ roots: notesByText, at: 0 });
      const [near, far] = channelEnds();
      const sentCalls: Uint8Array[] = [];
      (await Runtime.open(queryable, appListing([notes]))).serve(far);
      const snapshot = new Client(channelNoting(near, sentCalls)).snapshotNamed(await readHeadName(queryable));
      const { rows } = await snapshot.page("Notes", 0);
      expect(rows.map(({ link }) => link)).toEqual(notesByText.toReversed().map(({ link }) => link));
      expect(sentCalls).toHaveLength(3);
    },
  );

  it.each(["lists", "actions"] as const)(
    "fails %s() where the store fails to give what the reply leaves out, and leaves no read of it to fail unhandled",
    async (method) => {
      const orderingField = encodeObject(orderingFieldSchema, { field: "text", isDescending: false });
      const target = encodeObject(actionTargetSchema, { field: "image", schema: noteSchema });
      const list = encodeObject(listSchema, {
        name: "Notes",
        rows: noteSchema,
        order: [orderingField],
      });
      const action = encodeObject(actionSchema, {
        request: noteSchema,
        result: noteSchema,
        targets: setOf([target]),
      });
      const linksLeftToStore = new Set<Link<unknown>>([noteSchema.link, orderingField.link, target.link]);
      const [near, far] = channelEnds();
      answerCalls(
        far,
        [
          answerTo(listsCall, async () => ({ lists: [list] })),
          answerTo(actionsCall, async () => ({ actions: [action] })),
          answerTo(blobsCall, async () => {
            throw new Error("the store gave no blob");
          }),
        ],
        { scope: emptyScope, isKnownToHold: (link) => linksLeftToStore.has(link) },
      );
      const unhandledRejections: unknown[] = [];
      const keep = (reason: unknown) => unhandledRejections.push(reason);
      process.on("unhandledRejection", keep);
      onTestFinished(() => void process.off("unhandledRejection", keep));
      await expect(new Client(near)[method]()).rejects.toThrow("the store gave no blob");
      await setImmediate();
      expect(unhandledRejections).toEqual([]);
    },
  );

  it("reads of the store a row of a page that the store holds and the reply does not attach", async () => {
    const notes = listOf(heldBlobs.rowsOf(noteSchema), "Notes", [ascending("text")]);
    const [near, far] = channelEnds();
    const sentReplies: Uint8Array[] = [];
    const queryable = await queryableOfNote();
    (await Runtime.open(queryable, appListing([notes]))).serve(channelNoting(far, sentReplies));
    const { rows } = await new Client(near).snapshotNamed(await readHeadName(queryable)).page("Notes", 0);
    const [pageReply] = sentReplies;
    assert(pageReply !== undefined);
    expect(decodeBundle(pageReply).blobs.map(({ link }) => link)).not.toContain(note.link);
    expect(rows.map(({ link, bytes }) => [link, bytes])).toEqual([[note.link, note.bytes]]);
  });
});

const functionOverNotes = <F extends SchemaObject>(
  rowSchema: F,
  label: string,
  rows: (note: DataObject<typeof noteSchema>) => Iterable<NoInfer<DataWithTargetsOf<F>>>,
): NamedFunction<F> =>
  new NamedFunction(crypto.randomUUID(), label, rowSchema, async function* (object) {
    const note = objectFitting(object, noteSchema);
    if (note !== undefined) yield* rows(note);
  });

describe("a client of a runtime that is given the list of an index", () => {
  const notedTextSchema = schema("Noted Text", { text: string(), note: link() });
  const notedTextsOfNote = functionOverNotes(notedTextSchema, "noted texts", (noted) => {
    if (noted.data.text === "unreadable") throw new Error("the index does not read this note");
    return [{ text: noted.data.text, note: noted }];
  });
  const notedTexts = roots.rowsOfFunction(notedTextsOfNote);
  const notesList = listOf(notedTexts, "Notes by text", [ascending("text")]);
  const notesApp = appListing([notesList], [], [notedTextsOfNote]);

  async function queryableRecording(...texts: readonly string[]): Promise<Queryable> {
    const queryable = queryableOfApp(notesApp);
    await recordNotes(queryable, ...texts);
    return queryable;
  }

  async function recordNotes(queryable: Queryable, ...texts: readonly string[]): Promise<void> {
    const notes = texts.map((text) => encodeObject(noteSchema, { text }));
    await queryable.store.commit({ roots: notes, at: 0 });
  }

  const textsIn = (rows: readonly TaggedObject[]) => rows.map((row) => new DataObject(row, notedTextSchema).data.text);

  it("lists it where the app does, by the name it is given, the schema of the index and the order of the list", async () => {
    const lists = await clientOf(await queryableRecording(), notesApp).lists();
    expect(lists.map(({ name }) => name)).toEqual(["Roots", "Blobs", "Objects", "Links", "Notes by text"]);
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
    const snapshot = await snapshotOf(await queryableRecording("b", "c", "a"), notesApp);
    const page = await snapshot.page("Notes by text", 0, 10);
    expect(page).toMatchObject({ start: 0, rowCount: 3 });
    expect(textsIn(page.rows)).toEqual(["a", "b", "c"]);
    const lastPage = await snapshot.page("Notes by text", -2, 1);
    expect(lastPage).toMatchObject({ start: 1, rowCount: 3 });
    expect(textsIn(lastPage.rows)).toEqual(["b"]);
  });

  it("reads the rows of the list it is given as objects of the schema of the list, with the start and the row count of their page", async () => {
    const snapshot = await snapshotOf(await queryableRecording("b", "c", "a"), notesApp);
    const page = await snapshot.pageOf(notesList, -2, 2);
    expect(page).toMatchObject({ start: 1, rowCount: 3 });
    expect(page.rows.map(({ schema, data }) => [schema.link, data.text])).toEqual([
      [notedTextSchema.link, "b"],
      [notedTextSchema.link, "c"],
    ]);
  });

  it("reads a page of it with the rows of what was recorded since the one before", async () => {
    const queryable = await queryableRecording("b");
    const client = clientOf(queryable, notesApp);
    expect(textsIn((await (await client.snapshot()).page("Notes by text", 0, 10)).rows)).toEqual(["b"]);
    await recordNotes(queryable, "a");
    const page = await (await client.snapshot()).page("Notes by text", 0, 10);
    expect(page).toMatchObject({ rowCount: 2 });
    expect(textsIn(page.rows)).toEqual(["a", "b"]);
  });

  it("reads a page of it from a snapshot as that page was, though a row that comes before its rows was recorded since", async () => {
    const queryable = await queryableRecording("b", "c");
    const client = clientOf(queryable, notesApp);
    const snapshot = await client.snapshot();
    const earlier = await snapshot.pageOf(notesList, 1, 1);
    expect(textsIn(earlier.rows)).toEqual(["c"]);
    await recordNotes(queryable, "a");
    expect(textsIn((await (await client.snapshot()).pageOf(notesList, 1, 1)).rows)).toEqual(["b"]);
    expect(await snapshot.pageOf(notesList, 1, 1)).toEqual(earlier);
  });

  it("reads a page of it without the rows of what the index fails on", async () => {
    const snapshot = await snapshotOf(await queryableRecording("b", "unreadable", "a"), notesApp);
    const page = await snapshot.page("Notes by text", 0, 10);
    expect(page).toMatchObject({ start: 0, rowCount: 2 });
    expect(textsIn(page.rows)).toEqual(["a", "b"]);
  });

  it("reads a page of it without working out again the rows of the index that were read of the store before", async () => {
    let readCount = 0;
    const countedTextsOfNote = functionOverNotes(notedTextSchema, "counted texts", (noted) => {
      readCount += 1;
      return [{ text: noted.data.text, note: noted }];
    });
    const countedTexts = roots.rowsOfFunction(countedTextsOfNote);
    const countedTextsApp = appListing(
      [listOf(countedTexts, "Counted texts", [ascending("text")])],
      [],
      [countedTextsOfNote],
    );
    const queryable = queryableOfApp(countedTextsApp);
    await recordNotes(queryable, "a");
    const texts: string[] = [];
    for (const { data } of await readRows(
      new QueryableSnapshot(queryable, await queryable.store.readHead()),
      countedTexts,
    ))
      texts.push(data.text);
    expect(texts).toEqual(["a"]);
    const page = await (await snapshotOf(queryable, countedTextsApp)).page("Counted texts", 0, 1);
    expect(textsIn(page.rows)).toEqual(["a"]);
    expect(readCount).toBe(1);
  });
});

describe("a runtime", () => {
  it("is done with a channel on which a call for two blobs failed at the read of one with no read of the other left unfinished", async () => {
    const { backend, failFirstReadAmong, unfinishedReadCount } = backendFailingFirstRead();
    const queryable = await queryableOfNote(new Store(backend));
    const [near, far] = channelEnds();
    const service = (await Runtime.open(queryable, appListing())).serve(far);
    const client = new Client(near);
    failFirstReadAmong([note.link, image.link]);

    await expect(Promise.all([client.get(note.link), client.get(image.link)])).rejects.toThrow(
      "the store failed to read",
    );
    near.close();
    await service;
    expect(unfinishedReadCount()).toBe(0);
  });

  it("is not made with two lists of one name", async () => {
    const texts = roots
      .rowsOf(noteSchema)
      .rowsTaking(schema("Text", { text: string() }), (taking) => [taking.field("text", "text")]);
    const queryable = await queryableOfNote();
    const lists = [listOf(texts, "Notes", [ascending("text")]), listOf(texts, "Notes", [ascending("text")])];
    await expect(Runtime.open(queryable, appListing(lists))).rejects.toThrow("two lists are named Notes");
  });
});
