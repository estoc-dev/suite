import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { CollectionQueryable, recordedStatements } from "@estoc/collection";
import { type EncodedObject, encodeObject, type Link, LinkValue, linkOf, type ValueMap } from "@estoc/object";
import { type DataOf, integer, link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, RefusedBatch, Store } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { functionsMade, indexOverObjects, recordedStatementsIn } from "../../collection/test/objects.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { inboundSchema, ReceiveBundleTask, type ReceivedBundle } from "../src/index.ts";
import { tasksAt } from "./tasks.ts";

// why: every field these tests write, each optional, so that one schema takes all their objects.
const anything = schema("Anything", {
  text: optional(string()),
  name: optional(string()),
  image: optional(link()),
  icon: optional(link()),
  to: optional(link()),
});
const utf8 = (text: string) => new TextEncoder().encode(text);
const object = (data: DataOf<typeof anything>) => encodeObject(anything, data);
const bundleOf = (root: EncodedObject, blobs: Iterable<Uint8Array> = [...anything.blobs]) =>
  decodeBundle(encodeBundle(root.link, [root.bytes, ...blobs]));

function sides() {
  const queryable = new CollectionQueryable(new Store(new BlobsBackend(memoryDatabase())), functionsMade());
  return {
    queryable,
    receive: async (bundle: ReceivedBundle, at: number, via?: EncodedObject) =>
      tasksAt(queryable, at).run(new ReceiveBundleTask(bundle, via)),
  };
}

async function listOf<T>(links: AsyncIterable<T>): Promise<T[]> {
  const listed: T[] = [];
  for await (const link of links) listed.push(link);
  return listed;
}

describe("inboundSchema", () => {
  const blob = new LinkValue(linkOf(utf8("a blob")));

  it.each<[string, ValueMap]>([
    ["without via", { bundle: blob, at: 0 }],
    ["with via", { bundle: blob, at: 0, via: blob }],
  ])("takes an object %s", (_, data) => {
    expect(() => inboundSchema.validate(data)).not.toThrow();
  });

  it.each<[string, ValueMap]>([
    ["without a bundle", { at: 0 }],
    ["without at", { bundle: blob }],
    ["whose bundle is not a link", { bundle: "a blob", at: 0 }],
    ["whose via is not a link", { bundle: blob, at: 0, via: "a mailbox" }],
    ["whose at is not whole milliseconds", { bundle: blob, at: 0.5 }],
    ["with a field it does not name", { bundle: blob, at: 0, mailbox: blob }],
  ])("refuses an object %s", (_, data) => {
    expect(() => inboundSchema.validate(data)).toThrow();
  });
});

describe("ReceiveBundleTask", () => {
  it("keeps a bundle in the store, and records that it came in at the time of the task", async () => {
    const { queryable, receive } = sides();
    const image = utf8("an image");
    const note = object({ image: new LinkValue(linkOf(image)) });
    const inbound = await receive(bundleOf(note, [image, ...anything.blobs]), 1000);
    expect(inbound.data).toEqual({ bundle: new LinkValue(note.link), at: 1000 });
    expect(await queryable.store.get(note.link)).toEqual(note.bytes);
    expect(await queryable.store.get(linkOf(image))).toEqual(image);
    expect(await recordedStatementsIn(queryable)).toEqual([inbound.link]);
    expect(await queryable.store.get(inbound.link)).toEqual(inbound.bytes);
  });

  it("drops the blobs of a bundle outside its root's closure, whatever they link to", async () => {
    const { queryable, receive } = sides();
    const stray = object({ image: new LinkValue(linkOf(utf8("not in the bundle"))) });
    const note = object({ text: "hello" });
    await receive(bundleOf(note, [stray.bytes, ...anything.blobs]), 1000);
    expect(await queryable.store.get(note.link)).toEqual(note.bytes);
    expect(await queryable.store.get(stray.link)).toBeUndefined();
  });

  it("keeps the channel a bundle came in by with the record, and gives it as via", async () => {
    const { queryable, receive } = sides();
    const channel = schema("Channel", { name: string() });
    const mailbox = encodeObject(channel, { name: "a mailbox" });
    const note = object({ text: "hello" });
    const inbound = await receive(bundleOf(note), 1000, mailbox);
    expect(inbound.data).toEqual({ bundle: new LinkValue(note.link), at: 1000, via: new LinkValue(mailbox.link) });
    expect(await recordedStatementsIn(queryable)).toEqual([inbound.link]);
    expect(await queryable.store.get(mailbox.link)).toEqual(mailbox.bytes);
    expect(await queryable.store.get(channel.link)).toEqual(channel.bytes);
  });

  it("records a bundle once for each time it comes in", async () => {
    const { queryable, receive } = sides();
    const bundle = bundleOf(object({ text: "hello" }));
    const first = await receive(bundle, 1000);
    const second = await receive(bundle, 1001);
    expect(await recordedStatementsIn(queryable)).toEqual([first.link, second.link]);
  });

  it("records a bundle once when it comes in twice at the same time", async () => {
    const { queryable, receive } = sides();
    const bundle = bundleOf(object({ text: "hello" }));
    const first = await receive(bundle, 1000);
    const second = await receive(bundle, 1000);
    expect(second.link).toBe(first.link);
    expect(await recordedStatementsIn(queryable)).toEqual([first.link]);
  });

  it("takes a bundle that leaves out blobs the store holds", async () => {
    const { queryable, receive } = sides();
    const heldNote = object({ text: "held" });
    await queryable.store.commit({ roots: [heldNote.link], blobs: [heldNote.bytes, ...anything.blobs] });
    const reply = object({ to: new LinkValue(heldNote.link) });
    await receive(bundleOf(reply, []), 1000);
    expect(await queryable.store.get(reply.link)).toEqual(reply.bytes);
  });

  it("refuses a bundle that leaves out a blob of its root's closure that neither the store nor the rest of the batch holds", async () => {
    const { queryable, receive } = sides();
    const missing = utf8("not in the bundle");
    const note = object({ image: new LinkValue(linkOf(missing)) });
    await expect(receive(bundleOf(note), 1000)).rejects.toThrow(RefusedBatch);
    expect(await recordedStatementsIn(queryable)).toEqual([]);
    expect(await queryable.store.get(note.link)).toBeUndefined();
  });

  it("takes a bundle that leaves out a blob of its root's closure which the Inbound of the same batch gives", async () => {
    const { queryable, receive } = sides();
    const note = object({ text: "hello" });
    const inbound = await receive(bundleOf(note, [anything.bytes]), 1000);
    expect(await queryable.store.get(note.link)).toEqual(note.bytes);
    expect(await recordedStatementsIn(queryable)).toEqual([inbound.link]);
  });

  it("keeps neither the bundle nor a record of it when the channel links to a blob that nothing holds", async () => {
    const { queryable, receive } = sides();
    const mailbox = object({ name: "a mailbox", icon: new LinkValue(linkOf(utf8("not held"))) });
    const note = object({ text: "hello" });
    await expect(receive(bundleOf(note), 1000, mailbox)).rejects.toThrow(RefusedBatch);
    expect(await queryable.store.get(note.link)).toBeUndefined();
    expect(await recordedStatementsIn(queryable)).toEqual([]);
  });
});

describe("what ReceiveBundleTask records", () => {
  const arrivalSchema = schema("Arrival", { bundle: link<never>(), at: integer() });
  const cameIn = indexOverObjects(recordedStatements, inboundSchema, arrivalSchema, ({ data }) => [
    { bundle: data.bundle, at: data.at },
  ]);

  it("gives an index when each bundle came in, the earliest first", async () => {
    const { queryable, receive } = sides();
    const bundle = bundleOf(object({ text: "hello" }));
    await receive(bundle, 1000);
    await receive(bundle, 1001);
    const rows = await listOf(
      cameIn
        .rowsWhere("bundle", new LinkValue(bundle.link))
        .boundTo(queryable.collectionOf(await queryable.store.snapshot()))
        .orderedBy("at"),
    );
    expect(rows.map(({ data }) => data.at)).toEqual([1000, 1001]);
  });

  it("are the only Inbound an index reads: one that someone sends is a blob of the store", async () => {
    const { queryable, receive } = sides();
    const note = object({ text: "hello" });
    const sentInbound = encodeObject(inboundSchema, { bundle: new LinkValue(note.link as Link<never>), at: 0 });
    await receive(bundleOf(sentInbound, [note.bytes, ...anything.blobs, ...inboundSchema.blobs]), 1000);
    expect(await queryable.store.get(sentInbound.link)).toEqual(sentInbound.bytes);
    const rows = await listOf(
      cameIn.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy("bundle", "at"),
    );
    expect(rows.map(({ data }) => data)).toEqual([{ bundle: new LinkValue(sentInbound.link), at: 1000 }]);
  });
});
