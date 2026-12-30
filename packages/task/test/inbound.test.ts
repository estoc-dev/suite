import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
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
  schemaRoot,
  type ValueMap,
} from "@estoc/object";
import { ascending, QueryableSnapshot, roots } from "@estoc/query";
import { integer, link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it } from "vitest";
import { functionsMade, rowsOverObjects } from "../../query/test/functions.ts";
import { readRootLinks } from "../../query/test/links-read.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { encodeInbound, inboundSchema } from "../src/index.ts";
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

function sides() {
  const queryable = new TableQueryable(
    new Store(new BlobsBackend(memoryDatabase())),
    memoryDatabase(),
    functionsMade(),
  );
  return {
    queryable,
    receive: async (bundle: Bundle, at: number, via?: DataObject) => receiveBundle(hostAt(queryable, at), bundle, via),
  };
}

describe("inboundSchema", () => {
  const blob = new LinkValue(utf8("a blob").link);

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

describe("the Inbound of a bundle", () => {
  it("is refused by the compiler where it is asked of an object, which reads its links of what it was made with", () => {
    // @ts-expect-error: the root is read of a bundle over the scope given.
    () => encodeInbound(object({ text: "a note" }), emptyScope, 0);
  });

  it("keeps the bundle in the store once it is committed, and says that it came in at the time given", async () => {
    const { queryable, receive } = sides();
    const image = utf8("an image");
    const note = object({ image });
    const inbound = await receive(bundleOf(note, [image, anything, schemaRoot]), 1000);
    expect(inbound.data).toEqual({ bundle: new LinkValue(note.link), at: 1000 });
    expect(await queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
    expect(await queryable.store.get(image.link)).toEqual(image);
    expect(await readRootLinks(queryable)).toEqual([inbound.link]);
    expect(await queryable.store.get(inbound.link)).toMatchObject({ bytes: inbound.bytes });
  });

  it("drops the blobs of a bundle outside its root's closure, whatever they link to", async () => {
    const { queryable, receive } = sides();
    const stray = object({ image: utf8("not in the bundle") });
    const note = object({ text: "hello" });
    await receive(bundleOf(note, [stray, anything, schemaRoot]), 1000);
    expect(await queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
    expect(await queryable.store.get(stray.link)).toBeUndefined();
  });

  it("keeps the channel a bundle came in by with the record, and gives it as via", async () => {
    const { queryable, receive } = sides();
    const channel = schema("Channel", { name: string() });
    const mailbox = encodeObject(channel, { name: "a mailbox" });
    const note = object({ text: "hello" });
    const inbound = await receive(bundleOf(note), 1000, mailbox);
    expect(inbound.data).toEqual({
      bundle: new LinkValue(note.link),
      at: 1000,
      via: new LinkValue(mailbox.link),
    });
    expect(await readRootLinks(queryable)).toEqual([inbound.link]);
    expect(await queryable.store.get(mailbox.link)).toMatchObject({ bytes: mailbox.bytes });
    expect(await queryable.store.get(channel.link)).toMatchObject({ bytes: channel.bytes });
  });

  it("records a bundle once for each time it comes in", async () => {
    const { queryable, receive } = sides();
    const bundle = bundleOf(object({ text: "hello" }));
    const first = await receive(bundle, 1000);
    const second = await receive(bundle, 1001);
    expect(await readRootLinks(queryable)).toEqual([first.link, second.link].sort());
  });

  it("records a bundle once when it comes in twice at the same time", async () => {
    const { queryable, receive } = sides();
    const bundle = bundleOf(object({ text: "hello" }));
    const first = await receive(bundle, 1000);
    const second = await receive(bundle, 1000);
    expect(second.link).toBe(first.link);
    expect(await readRootLinks(queryable)).toEqual([first.link]);
  });

  it("takes a bundle that leaves out blobs the store holds", async () => {
    const { queryable, receive } = sides();
    const heldNote = object({ text: "held" });
    await queryable.store.commit({ roots: [heldNote], at: 0 });
    const reply = object({ to: heldNote });
    await receive(bundleOf(reply, []), 1000);
    expect(await queryable.store.get(reply.link)).toMatchObject({ bytes: reply.bytes });
  });

  it("refuses a bundle that leaves out a blob of its root's closure that neither the store nor the rest of the batch holds", async () => {
    const { queryable, receive } = sides();
    const missing = utf8("not in the bundle");
    const note = object({ image: missing });
    await expect(receive(bundleOf(note), 1000)).rejects.toThrow(new AbsentLinkedBlob(note.link, missing.link));
    expect(await readRootLinks(queryable)).toEqual([]);
    expect(await queryable.store.get(note.link)).toBeUndefined();
  });

  it("refuses a bundle that leaves out a blob of its root's closure, though the Inbound recorded with it reads that blob", async () => {
    const { queryable, receive } = sides();
    const note = object({ text: "hello" });
    await expect(receive(bundleOf(note, [anything]), 1000)).rejects.toThrow(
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
    const output = await encodeInbound(bundleOf(reply, []), reading.scope, 1000);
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
  const arrivalSchema = schema("Arrival", { bundle: link(), at: integer() });
  const cameIn = rowsOverObjects(roots, inboundSchema, arrivalSchema, async function* (inbound) {
    yield { bundle: await inbound.readLinkedBlob(inbound.data.bundle.link), at: inbound.data.at };
  });

  it("gives an index when each bundle came in, the earliest first", async () => {
    const { queryable, receive } = sides();
    const bundle = bundleOf(object({ text: "hello" }));
    await receive(bundle, 1000);
    await receive(bundle, 1001);
    const rows = await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
      cameIn.rowsWhere("bundle", bundle.root.link).orderedBy(ascending("at")),
    );
    expect(rows.map(({ data }) => data.at)).toEqual([1000, 1001]);
  });

  it("are the only Inbound an index reads: one that someone sends is a blob of the store", async () => {
    const { queryable, receive } = sides();
    const note = object({ text: "hello" });
    const sentInbound = encodeObject(inboundSchema, { bundle: note, at: 0 });
    await receive(bundleOf(sentInbound, [note, anything, schemaRoot, inboundSchema, schemaRoot]), 1000);
    expect(await queryable.store.get(sentInbound.link)).toMatchObject({ bytes: sentInbound.bytes });
    const rows = await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
      cameIn.orderedBy(ascending("bundle"), ascending("at")),
    );
    expect(rows.map(({ data }) => data)).toEqual([{ bundle: new LinkValue(sentInbound.link), at: 1000 }]);
  });
});
