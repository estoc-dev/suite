import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import { Collection, encodeCollection } from "@estoc/collection";
import { identitySchema } from "@estoc/identity";
import {
  AbsentLinkedBlob,
  type Blob,
  Closure,
  type DataObject,
  type DataWithTargetsOf,
  decodeBlob,
  emptyScope,
  encodeObject,
  LinkValue,
  readReachedBlobs,
  schemaRoot,
  type ValueMap,
} from "@estoc/object";
import { arrivals, ascending, heldBlobs, type InputReads, type Query, QueryableSnapshot, roots } from "@estoc/query";
import { link, optional, schema, string, unixMilliseconds } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it } from "vitest";
import { readRootLinks } from "../../query/test/links-read.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  collectionsReceivedFrom,
  encodeInbound,
  type InboundSource,
  inboundSchema,
  objectsReceivedFrom,
  recordedInbounds,
  recordedWrittenObjects,
  writtenObjectSchema,
} from "../src/index.ts";
import { hostAt, readingOf, receiveBundle } from "./hosts.ts";

const anything = schema("Anything", {
  text: optional(string()),
  name: optional(string()),
  image: optional(link()),
  icon: optional(link()),
  to: optional(link()),
});
const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));
const object = (data: DataWithTargetsOf<typeof anything>) => encodeObject(anything, data);
const bundleOf = (root: DataObject, blobs: Iterable<Blob> = [anything, schemaRoot]) =>
  decodeBundle(encodeBundle(root.link, [root, ...blobs]));
const readBundleOf = async (root: DataObject) => bundleOf(root, await readReachedBlobs(root));
const collectionOf = (...roots: readonly Blob[]) => encodeCollection(new Collection(roots));
const mailbox = encodeObject(schema("Channel", { name: string() }), { name: "a mailbox" });
const alice = encodeObject(identitySchema, { key: utf8("the key of Alice") });
const bob = encodeObject(identitySchema, { key: utf8("the key of Bob") });

function sides() {
  const queryable = new TableQueryable(new Store(new BlobsBackend(memoryDatabase())), memoryDatabase());
  return {
    queryable,
    receive: async (bundle: Bundle, source?: InboundSource, at = 0) =>
      receiveBundle(hostAt(queryable, at), bundle, source),
  };
}

const readLinksOver = async (reads: InputReads, blobs: Query) =>
  (await readRows(reads, blobs.linkRows())).map(({ data }) => data.link.link).sort();
const readsOfHead = async ({ queryable }: ReturnType<typeof sides>) =>
  queryable.readsOf(await queryable.store.readHead());

describe("inboundSchema", () => {
  const blob = new LinkValue(utf8("a blob").link);

  it.each<[string, ValueMap]>([
    ["with an object alone", { object: blob }],
    ["with from", { from: blob, object: blob }],
    ["with via", { object: blob, via: blob }],
    ["with from and via", { from: blob, object: blob, via: blob }],
  ])("takes an object %s", (_, data) => {
    expect(() => inboundSchema.validate(data)).not.toThrow();
  });

  it.each<[string, ValueMap]>([
    ["without an object", { via: blob }],
    ["whose object is not a link", { object: "a blob" }],
    ["whose from is not a link", { from: "Alice", object: blob }],
    ["whose via is not a link", { object: blob, via: "a mailbox" }],
    ["with a field it does not name", { object: blob, at: 0 }],
  ])("refuses an object %s", (_, data) => {
    expect(() => inboundSchema.validate(data)).toThrow();
  });
});

describe("the Inbound of a bundle", () => {
  it("is refused by the compiler where it is asked of an object, which reads its links of what it was made with", () => {
    // @ts-expect-error: the root is read of a bundle over the scope given.
    () => encodeInbound(object({ text: "a note" }), emptyScope);
  });

  it("keeps the bundle in the store once it is committed, and links to its root", async () => {
    const { queryable, receive } = sides();
    const image = utf8("an image");
    const note = object({ image });
    const inbound = await receive(bundleOf(note, [image, anything, schemaRoot]));
    expect(inbound.data).toEqual({ object: new LinkValue(note.link) });
    expect(await queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
    expect(await queryable.store.get(image.link)).toEqual(image);
    expect(await readRootLinks(queryable)).toEqual([inbound.link]);
    expect(await queryable.store.get(inbound.link)).toMatchObject({ bytes: inbound.bytes });
  });

  it("links to its root where that is a Collection, each of whose roots the store keeps with its closure", async () => {
    const { queryable, receive } = sides();
    const image = utf8("an image");
    const [letter, receipt] = [object({ text: "a letter", image }), object({ text: "a receipt" })];
    const collection = collectionOf(letter, receipt);
    const inbound = await receive(await readBundleOf(collection));
    expect(inbound.data).toEqual({ object: new LinkValue(collection.link) });
    expect(await readRootLinks(queryable)).toEqual([inbound.link]);
    expect(await queryable.store.get(letter.link)).toMatchObject({ bytes: letter.bytes });
    expect(await queryable.store.get(receipt.link)).toMatchObject({ bytes: receipt.bytes });
    expect(await queryable.store.get(image.link)).toEqual(image);
  });

  it("drops the blobs of a bundle outside its root's closure, whatever they link to", async () => {
    const { queryable, receive } = sides();
    const stray = object({ image: utf8("not in the bundle") });
    const note = object({ text: "hello" });
    await receive(bundleOf(note, [stray, anything, schemaRoot]));
    expect(await queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
    expect(await queryable.store.get(stray.link)).toBeUndefined();
  });

  it("keeps the channel a bundle came in by with the record, and gives it as via", async () => {
    const { queryable, receive } = sides();
    const note = object({ text: "hello" });
    const inbound = await receive(bundleOf(note), { via: mailbox });
    expect(inbound.data).toEqual({
      object: new LinkValue(note.link),
      via: new LinkValue(mailbox.link),
    });
    expect(await readRootLinks(queryable)).toEqual([inbound.link]);
    expect(await queryable.store.get(mailbox.link)).toMatchObject({ bytes: mailbox.bytes });
    expect(await queryable.store.get(mailbox.schema.link)).toMatchObject({ bytes: mailbox.schema.bytes });
  });

  it("keeps the one a bundle was taken from with the record, and gives it as from", async () => {
    const { queryable, receive } = sides();
    const note = object({ text: "hello" });
    const inbound = await receive(bundleOf(note), { from: alice });
    expect(inbound.data).toEqual({ from: new LinkValue(alice.link), object: new LinkValue(note.link) });
    expect(await readRootLinks(queryable)).toEqual([inbound.link]);
    expect(await queryable.store.get(alice.link)).toMatchObject({ bytes: alice.bytes });
  });

  it("records a bundle once for each one it was taken from and each channel it came in by, each of the same root", async () => {
    const { queryable, receive } = sides();
    const bundle = bundleOf(object({ text: "hello" }));
    const inbounds = [
      await receive(bundle),
      await receive(bundle, { from: alice }),
      await receive(bundle, { via: mailbox }),
    ];
    expect(await readRootLinks(queryable)).toEqual(inbounds.map(({ link }) => link).sort());
    expect(new Set(inbounds.map(({ data }) => data.object.link))).toEqual(new Set([bundle.root.link]));
  });

  it("records a bundle once when it comes in again from the same one by the same channel, whenever that is", async () => {
    const { queryable, receive } = sides();
    const bundle = bundleOf(object({ text: "hello" }));
    const first = await receive(bundle, { from: alice, via: mailbox }, 1000);
    const second = await receive(bundle, { from: alice, via: mailbox }, 1001);
    expect(second.link).toBe(first.link);
    expect(await readRootLinks(queryable)).toEqual([first.link]);
  });

  it("takes a bundle that leaves out blobs the store holds", async () => {
    const { queryable, receive } = sides();
    const heldNote = object({ text: "held" });
    await queryable.store.commit({ roots: [heldNote], at: 0 });
    const reply = object({ to: heldNote });
    await receive(bundleOf(reply, []));
    expect(await queryable.store.get(reply.link)).toMatchObject({ bytes: reply.bytes });
  });

  it("refuses a bundle that leaves out an image that its root links to and the store does not hold", async () => {
    const { queryable, receive } = sides();
    const missing = utf8("not in the bundle");
    const note = object({ image: missing });
    await expect(receive(bundleOf(note))).rejects.toThrow(new AbsentLinkedBlob(note.link, missing.link));
    expect(await readRootLinks(queryable)).toEqual([]);
    expect(await queryable.store.get(note.link)).toBeUndefined();
  });

  it("refuses a bundle that leaves out the schema root, though an Inbound encoded here would bring that blob with it", async () => {
    const { queryable, receive } = sides();
    const note = object({ text: "hello" });
    await expect(receive(bundleOf(note, [anything]))).rejects.toThrow(
      new AbsentLinkedBlob(anything.link, schemaRoot.link),
    );
    expect(await queryable.store.get(note.link)).toBeUndefined();
    expect(await readRootLinks(queryable)).toEqual([]);
  });

  it("reads the closure of the bundle before it is committed, of the scope what the bundle leaves out", async () => {
    const { queryable } = sides();
    const heldNote = object({ text: "held", image: utf8("an image") });
    await queryable.store.commit({ roots: [heldNote], at: 0 });
    const reply = object({ to: heldNote });
    const reading = await readingOf(queryable);
    const output = await encodeInbound(bundleOf(reply, []), reading.scope);
    const links = [...(await Closure.readFrom(output)).blobs.keys()].sort();
    expect(links).toEqual(
      expect.arrayContaining([
        reply.link,
        ...(await Closure.readFrom(await reading.readObject(heldNote.link))).blobs.keys(),
      ]),
    );
    await queryable.store.commit({ roots: [output], at: 0 });
    const snapshot = await queryable.store.readHead();
    expect([...(await Closure.readFrom(await snapshot.readObject(output.link))).blobs.keys()].sort()).toEqual(links);
  });
});

describe("the Inbounds committed", () => {
  const inboundsWithObject = recordedInbounds.rowsTaking(
    schema("Recorded Inbound", { inbound: link(), object: link() }),
    (taking) => [taking.link("inbound"), taking.field("object", "object")],
  );

  it("give an index when the store first held each, the earliest first", async () => {
    const { queryable, receive } = sides();
    const bundle = bundleOf(object({ text: "hello" }));
    const first = await receive(bundle, {}, 1000);
    const second = await receive(bundle, { via: mailbox }, 1001);
    const rows = await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
      inboundsWithObject
        .rowsWhere("object", bundle.root.link)
        .rowsJoinedWhere(arrivals, (sides) => [sides.same("inbound", "object")])
        .rowsTaking(schema("Inbound Arrival", { inbound: link(), at: unixMilliseconds() }), (taking) => [
          taking.fieldAt("inbound", "left", "inbound"),
          taking.fieldAt("at", "right", "at"),
        ])
        .orderedBy(ascending("at")),
    );
    expect(rows.map(({ data }) => data)).toEqual([
      { inbound: new LinkValue(first.link), at: 1000 },
      { inbound: new LinkValue(second.link), at: 1001 },
    ]);
  });

  it("are the only Inbound an index reads: one that someone sends is a blob of the store", async () => {
    const store = sides();
    const { queryable, receive } = store;
    const sentInbound = encodeObject(inboundSchema, { from: alice, object: object({ text: "hello" }) });
    const inbound = await receive(await readBundleOf(sentInbound), { from: bob });
    expect(await queryable.store.get(sentInbound.link)).toMatchObject({ bytes: sentInbound.bytes });
    const rows = await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
      inboundsWithObject.orderedBy(ascending("inbound")),
    );
    expect(rows.map(({ data }) => data)).toEqual([
      { inbound: new LinkValue(inbound.link), object: new LinkValue(sentInbound.link) },
    ]);
    const reads = await readsOfHead(store);
    expect(await readLinksOver(reads, objectsReceivedFrom(alice.link))).toEqual([]);
    expect(await readLinksOver(reads, objectsReceivedFrom(bob.link))).toEqual([sentInbound.link]);
  });
});

describe("the objects and the Collections received from an identity", () => {
  const image = utf8("an image");
  const [letter, receipt] = [object({ text: "a letter", image }), object({ text: "a receipt" })];

  it("are each object that it handed over and the Collections among them, and none of what another or no one known handed over", async () => {
    const store = sides();
    const collection = collectionOf(receipt);
    await store.receive(await readBundleOf(letter), { from: alice });
    await store.receive(await readBundleOf(collection), { from: alice });
    await store.receive(bundleOf(object({ text: "a note" })));
    const reads = await readsOfHead(store);
    expect(await readLinksOver(reads, objectsReceivedFrom(alice.link))).toEqual([letter.link, collection.link].sort());
    expect(await readLinksOver(reads, collectionsReceivedFrom(alice.link))).toEqual([collection.link]);
    expect(await readLinksOver(reads, objectsReceivedFrom(bob.link))).toEqual([]);
    expect(await readLinksOver(reads, collectionsReceivedFrom(bob.link))).toEqual([]);
  });

  it("hold an object once, however many Inbounds from the identity lead to it", async () => {
    const store = sides();
    const collection = collectionOf(letter, receipt);
    await store.receive(await readBundleOf(collection), { from: alice });
    await store.receive(await readBundleOf(collection), { from: alice, via: mailbox });
    const reads = await readsOfHead(store);
    expect(await readRows(reads, recordedInbounds.rowsWhere("from", alice.link))).toHaveLength(2);
    expect(await readLinksOver(reads, objectsReceivedFrom(alice.link))).toEqual([collection.link]);
    expect(await readLinksOver(reads, collectionsReceivedFrom(alice.link))).toEqual([collection.link]);
  });

  it("are read by a query in turn as its roots, whose closure holds the roots of a Collection among them", async () => {
    const store = sides();
    await store.receive(await readBundleOf(collectionOf(letter)), { from: alice });
    await store.receive(await readBundleOf(receipt), { from: alice });
    const reads = await readsOfHead(store);
    const readsOfObjects = store.queryable.readsOf(reads.bind(objectsReceivedFrom(alice.link)));
    expect(await readLinksOver(readsOfObjects, roots.rowsOf(anything))).toEqual([receipt.link]);
    expect(await readLinksOver(readsOfObjects, heldBlobs.rowsOf(anything))).toEqual([letter.link, receipt.link].sort());
    expect(await readLinksOver(readsOfObjects, heldBlobs)).toContain(image.link);
  });

  it("leave out a blob that is not an object, which an Inbound that another wrote may link to", async () => {
    const store = sides();
    const inboundOfAnyBlob = schema("Inbound", { from: optional(link()), object: link(), via: optional(link()) });
    const inboundsFromBob = [letter, utf8("a scan")].map((blob) =>
      encodeObject(inboundOfAnyBlob, { from: alice, object: blob }),
    );
    for (const inbound of inboundsFromBob) await store.receive(await readBundleOf(inbound), { from: bob });
    const reads = await readsOfHead(store);
    const readsOfObjects = store.queryable.readsOf(reads.bind(objectsReceivedFrom(bob.link)));
    expect(await readLinksOver(readsOfObjects, recordedInbounds)).toEqual(
      inboundsFromBob.map(({ link }) => link).sort(),
    );
    expect(await readLinksOver(readsOfObjects, objectsReceivedFrom(alice.link))).toEqual([letter.link]);
  });

  it("are none of a view that leaves the Inbounds from the identity out, which reads the closure of each root it keeps", async () => {
    const store = sides();
    const writtenLetter = encodeObject(writtenObjectSchema, { object: letter, at: 0 });
    const collection = collectionOf(letter, receipt);
    await store.queryable.store.commit({ roots: [writtenLetter], at: 0 });
    await store.receive(await readBundleOf(collection), { from: alice });
    const inboundFromBob = await store.receive(await readBundleOf(receipt), { from: bob });
    const reads = await readsOfHead(store);
    const rootsKept = recordedWrittenObjects.objects().union(recordedInbounds.rowsWhere("from", bob.link).objects());
    const readsOfKept = store.queryable.readsOf(reads.bind(rootsKept));
    const readClosureLinks = async (root: DataObject) => [...(await Closure.readFrom(root)).blobs.keys()];

    expect(await readLinksOver(readsOfKept, objectsReceivedFrom(alice.link))).toEqual([]);
    expect(await readLinksOver(readsOfKept, objectsReceivedFrom(bob.link))).toEqual([receipt.link]);
    expect(await readLinksOver(readsOfKept, recordedWrittenObjects.blobsLinkedAt("object"))).toEqual([letter.link]);
    expect(await readLinksOver(readsOfKept, heldBlobs)).toEqual(
      [...new Set([...(await readClosureLinks(writtenLetter)), ...(await readClosureLinks(inboundFromBob))])].sort(),
    );
    expect(await readLinksOver(reads, objectsReceivedFrom(alice.link))).toEqual([collection.link]);
  });
});
