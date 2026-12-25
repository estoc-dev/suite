import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  type Blob,
  Closure,
  DataObject,
  type DataOf,
  DecodedObject,
  decodeBlob,
  ExtendedScope,
  encodeObject,
  Reference,
  type Scope,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { ascending, QueryableSnapshot, recordedStatements } from "@estoc/query";
import { RecordStore, recordOf } from "@estoc/record";
import { integer, link, optional, schema, string } from "@estoc/schema";
import { BlobsBackend, RefusedBatch, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table";
import { describe, expect, it } from "vitest";
import { functionsMade, rowsOverObjects } from "../../query/test/functions.ts";
import { recordedStatementsIn } from "../../query/test/links-read.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { commitTaskBatch, inboundSchema, ReceiveBundleTask } from "../src/index.ts";
import { readingOf, receiveBundle, tasksAt } from "./tasks.ts";

const noBlobs: Scope = { get: async () => undefined };

const anything = schema("Anything", {
  text: optional(string()),
  name: optional(string()),
  image: optional(link()),
  icon: optional(link()),
  to: optional(link()),
});
const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));
const object = (data: DataOf<typeof anything>) => encodeObject(anything, data);
const bundleOf = (root: DataObject, blobs: Iterable<Blob> = [anything, schemaRoot]) =>
  decodeBundle(encodeBundle(root.link, [root, ...blobs]));

function sides() {
  const queryable = new TableQueryable(
    new RecordStore(new Store(new BlobsBackend(memoryDatabase()))),
    memoryDatabase(),
    functionsMade(),
  );
  return {
    queryable,
    receive: async (bundle: Bundle, at: number, via?: DataObject) => receiveBundle(tasksAt(queryable, at), bundle, via),
  };
}

describe("inboundSchema", () => {
  const blob = Reference.fromBlob(utf8("a blob"));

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
  it("is refused by the compiler where it is given an object, which reads its links of what it was made with", () => {
    new ReceiveBundleTask(bundleOf(object({ text: "a note" })));
    // @ts-expect-error: the task makes the object of a bundle over its own reading.
    new ReceiveBundleTask(object({ text: "a note" }));
  });

  it("keeps a bundle in the store, and records that it came in at the time of the task", async () => {
    const { queryable, receive } = sides();
    const image = utf8("an image");
    const note = object({ image: Reference.fromBlob(image) });
    const inbound = await receive(bundleOf(note, [image, anything, schemaRoot]), 1000);
    expect(inbound.data).toEqual({ bundle: Reference.fromBlob(note), at: 1000 });
    expect(await queryable.store.get(note.link)).toMatchObject({ bytes: note.bytes });
    expect(await queryable.store.get(image.link)).toEqual(image);
    expect(await recordedStatementsIn(queryable)).toEqual([inbound.link]);
    expect(await queryable.store.get(inbound.link)).toMatchObject({ bytes: inbound.bytes });
  });

  it("drops the blobs of a bundle outside its root's closure, whatever they link to", async () => {
    const { queryable, receive } = sides();
    const stray = object({ image: Reference.fromBlob(utf8("not in the bundle")) });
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
    expect(inbound.data).toEqual({ bundle: Reference.fromBlob(note), at: 1000, via: Reference.fromBlob(mailbox) });
    expect(await recordedStatementsIn(queryable)).toEqual([inbound.link]);
    expect(await queryable.store.get(mailbox.link)).toMatchObject({ bytes: mailbox.bytes });
    expect(await queryable.store.get(channel.link)).toMatchObject({ bytes: channel.bytes });
  });

  it("records a bundle once for each time it comes in", async () => {
    const { queryable, receive } = sides();
    const bundle = bundleOf(object({ text: "hello" }));
    const first = await receive(bundle, 1000);
    const second = await receive(bundle, 1001);
    expect(await recordedStatementsIn(queryable)).toEqual([first.link, second.link].sort());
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
    await queryable.store.commit({ roots: [heldNote] });
    const reply = object({ to: Reference.fromBlob(heldNote) });
    await receive(bundleOf(reply, []), 1000);
    expect(await queryable.store.get(reply.link)).toMatchObject({ bytes: reply.bytes });
  });

  it("refuses a bundle that leaves out a blob of its root's closure that neither the store nor the rest of the batch holds", async () => {
    const { queryable, receive } = sides();
    const missing = utf8("not in the bundle");
    const note = object({ image: Reference.fromBlob(missing) });
    await expect(receive(bundleOf(note), 1000)).rejects.toThrow(RefusedBatch);
    expect(await recordedStatementsIn(queryable)).toEqual([]);
    expect(await queryable.store.get(note.link)).toBeUndefined();
  });

  it("refuses a bundle that leaves out a blob of its root's closure, though the Inbound recorded with it reads that blob", async () => {
    const { queryable, receive } = sides();
    const note = object({ text: "hello" });
    await expect(receive(bundleOf(note, [anything]), 1000)).rejects.toThrow(RefusedBatch);
    expect(await queryable.store.get(note.link)).toBeUndefined();
    expect(await recordedStatementsIn(queryable)).toEqual([]);
  });

  it("gives an Inbound that reads the closure of the bundle before its batch is put, of the reading what the bundle leaves out", async () => {
    const { queryable } = sides();
    const heldNote = object({ text: "held", image: Reference.fromBlob(utf8("an image")) });
    await queryable.store.commit({ roots: [heldNote] });
    const reply = object({ to: Reference.fromBlob(heldNote) });
    const reading = await readingOf(queryable, 1000);
    const { output, batch } = await new ReceiveBundleTask(bundleOf(reply, [])).outcomeAt(reading);
    const links = [...(await Closure.readFrom(output)).blobs.keys()].sort();
    expect(links).toEqual(
      expect.arrayContaining([
        reply.link,
        ...(await Closure.readFrom(await reading.readObject(heldNote.link))).blobs.keys(),
      ]),
    );
    await commitTaskBatch(batch ?? {}, queryable.store);
    const snapshot = await queryable.store.snapshot();
    expect([...(await Closure.readFrom(await snapshot.readObject(output.link))).blobs.keys()].sort()).toEqual(links);
  });

  it("refuses a bundle whose root reaches a Record that the store does not hold, and takes the same bundle once it holds the Record", async () => {
    const { queryable, receive } = sides();
    const note = object({ text: "a note" });
    const pointer = object({ to: Reference.fromBlob(recordOf(note)) });
    const bundle = decodeBundle(encodeBundle(pointer.link, (await Closure.readFrom(pointer)).blobs.values()));
    await expect(receive(bundle, 1000)).rejects.toThrow(RefusedBatch);
    expect(await recordedStatementsIn(queryable)).toEqual([]);
    await commitTaskBatch({ statements: [note] }, queryable.store);
    const inbound = await receive(bundle, 1001);
    expect(await queryable.store.get(pointer.link)).toMatchObject({ bytes: pointer.bytes });
    expect(await recordedStatementsIn(queryable)).toEqual([note.link, inbound.link].sort());
  });

  it("refuses a bundle whose root is a Record, whether or not the store holds that Record", async () => {
    const { queryable, receive } = sides();
    const [note, heldNote] = [object({ text: "a note" }), object({ text: "held" })];
    const bundleOfRecord = async (record: DataObject) =>
      decodeBundle(encodeBundle(record.link, (await Closure.readFrom(record)).blobs.values()));
    await commitTaskBatch({ statements: [heldNote] }, queryable.store);
    await expect(receive(await bundleOfRecord(recordOf(note)), 1000)).rejects.toThrow(RefusedBatch);
    await expect(receive(await bundleOfRecord(recordOf(heldNote)), 1000)).rejects.toThrow(RefusedBatch);
    expect(await recordedStatementsIn(queryable)).toEqual([heldNote.link]);
  });

  it("refuses a bundle that leaves out a blob which the store lacked at the reading, though another batch brings the blob in before the commit", async () => {
    const { queryable } = sides();
    const image = object({ text: "left out of the bundle" });
    const note = object({ image: Reference.fromBlob(image) });
    const receiveTask = new ReceiveBundleTask(bundleOf(note));
    const read = Promise.withResolvers<void>();
    const broughtIn = Promise.withResolvers<void>();
    const run = tasksAt(queryable, 1000).run({
      async outcomeAt(reading) {
        const outcome = await receiveTask.outcomeAt(reading);
        read.resolve();
        await broughtIn.promise;
        return outcome;
      },
    });
    await read.promise;
    await queryable.store.commit({ roots: [image] });
    broughtIn.resolve();
    await expect(run).rejects.toThrow(RefusedBatch);
    expect(await recordedStatementsIn(queryable)).toEqual([]);
    expect(await queryable.store.get(note.link)).toBeUndefined();
    const inbound = await tasksAt(queryable, 2000).run(receiveTask);
    expect(inbound.data.at).toBe(2000);
    expect([...(await Closure.readFrom(inbound)).blobs.keys()]).toContain(image.link);
  });

  it("keeps neither the bundle nor a record of it when the channel links to a blob that nothing holds", async () => {
    const { queryable, receive } = sides();
    const mailbox = object({ name: "a mailbox", icon: Reference.fromBlob(utf8("not held")) });
    const mailboxReadingNoIcon = new DataObject(
      new TaggedObject(new DecodedObject(mailbox.bytes), new ExtendedScope(noBlobs, [anything, schemaRoot])),
      anything,
    );
    const note = object({ text: "hello" });
    await expect(receive(bundleOf(note), 1000, mailboxReadingNoIcon)).rejects.toThrow(RefusedBatch);
    expect(await queryable.store.get(note.link)).toBeUndefined();
    expect(await recordedStatementsIn(queryable)).toEqual([]);
  });
});

describe("what ReceiveBundleTask records", () => {
  const arrivalSchema = schema("Arrival", { bundle: link(), at: integer() });
  const cameIn = rowsOverObjects(recordedStatements, inboundSchema, arrivalSchema, ({ data }) => [
    { bundle: data.bundle, at: data.at },
  ]);

  it("gives an index when each bundle came in, the earliest first", async () => {
    const { queryable, receive } = sides();
    const bundle = bundleOf(object({ text: "hello" }));
    await receive(bundle, 1000);
    await receive(bundle, 1001);
    const rows = await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
      cameIn.rowsWhere("bundle", bundle.root.link).orderedBy(ascending("at")),
    );
    expect(rows.map(({ data }) => data.at)).toEqual([1000, 1001]);
  });

  it("are the only Inbound an index reads: one that someone sends is a blob of the store", async () => {
    const { queryable, receive } = sides();
    const note = object({ text: "hello" });
    const sentInbound = encodeObject(inboundSchema, { bundle: Reference.fromBlob(note), at: 0 });
    await receive(bundleOf(sentInbound, [note, anything, schemaRoot, inboundSchema, schemaRoot]), 1000);
    expect(await queryable.store.get(sentInbound.link)).toMatchObject({ bytes: sentInbound.bytes });
    const rows = await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
      cameIn.orderedBy(ascending("bundle"), ascending("at")),
    );
    expect(rows.map(({ data }) => data)).toEqual([{ bundle: Reference.fromBlob(sentInbound), at: 1000 }]);
  });
});
