import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { Collection, encodeCollection } from "@estoc/collection";
import { identitySchema } from "@estoc/identity";
import { type Blob, decodeBlob, encodeObject, readReachedBlobs, type TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readLinks } from "../../query/test/links-read.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import {
  objectBatchesReceivedFrom,
  objectBatchSchema,
  receiptSchema,
  receiptsReceivedFrom,
  rootsReceivedFrom,
  writtenObjectsOf,
} from "../src/index.ts";
import { hostAt, type InboundSource, linksOf, receiveBundle } from "./hosts.ts";

const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));
const alice = encodeObject(identitySchema, { key: utf8("the key of Alice") });
const bob = encodeObject(identitySchema, { key: utf8("the key of Bob") });
const noteSchema = schema("Note", { text: string() });
const encodeNote = (text: string) => encodeObject(noteSchema, { text });
const [milk, eggs] = [encodeNote("milk"), encodeNote("eggs")];
const collectionOf = (...roots: readonly Blob[]) => encodeCollection(new Collection(roots));
const objectBatchOf = (...roots: readonly Blob[]) =>
  encodeObject(objectBatchSchema, { collection: collectionOf(...roots) });
const objectBatchOfNote = encodeObjectLinkingAnywhere(objectBatchSchema, { collection: eggs });
const emptyQueryable = () => new TableQueryable(new Store(new BlobsBackend(memoryDatabase())), memoryDatabase());
const receive = async (queryable: Queryable, root: TaggedObject, source: InboundSource = { from: alice }) =>
  receiveBundle(hostAt(queryable), decodeBundle(encodeBundle(root.link, await readReachedBlobs(root))), source);

describe("the Object Batches received from an identity", () => {
  it("are each Object Batch that the identity handed over, and not one that only another or no one known handed over or that was only written here", async () => {
    const queryable = emptyQueryable();
    const [fromAlice, fromBob, fromNoOneKnown, written] = [
      objectBatchOf(milk),
      objectBatchOf(eggs),
      objectBatchOf(milk, eggs),
      objectBatchOf(),
    ];
    await receive(queryable, fromAlice);
    await receive(queryable, fromBob, { from: bob });
    await receive(queryable, fromNoOneKnown, {});
    await queryable.store.commit({ roots: writtenObjectsOf([written], 0), at: 0 });

    expect(await readLinks(queryable, objectBatchesReceivedFrom(alice.link))).toEqual([fromAlice.link]);
    expect(await readLinks(queryable, rootsReceivedFrom(alice.link))).toEqual(linksOf([fromAlice, milk]).sort());
  });

  it("are not an Object Batch whose `collection` links to what is not a Collection", async () => {
    const queryable = emptyQueryable();
    const objectBatch = objectBatchOf(milk);
    await receive(queryable, objectBatch);
    await receive(queryable, objectBatchOfNote);

    expect(await readLinks(queryable, objectBatchesReceivedFrom(alice.link))).toEqual([objectBatch.link]);
  });
});

describe("the roots received from an identity", () => {
  it("are each object that it handed over, and each object or file in the Collection of an Object Batch among them", async () => {
    const queryable = emptyQueryable();
    const scan = utf8("a scan");
    const objectBatch = objectBatchOf(eggs, scan);
    await receive(queryable, milk);
    await receive(queryable, objectBatch);

    expect(await readLinks(queryable, rootsReceivedFrom(alice.link))).toEqual(
      [milk.link, objectBatch.link, eggs.link, scan.link].sort(),
    );
  });

  it("are a Collection alone where it is handed over by itself, and the roots of it as well once an Object Batch of it is", async () => {
    const queryable = emptyQueryable();
    const collection = collectionOf(milk, eggs);
    await receive(queryable, collection);
    expect(await readLinks(queryable, rootsReceivedFrom(alice.link))).toEqual([collection.link]);

    const objectBatch = encodeObject(objectBatchSchema, { collection });
    await receive(queryable, objectBatch);
    expect(await readLinks(queryable, rootsReceivedFrom(alice.link))).toEqual(
      linksOf([collection, objectBatch, milk, eggs]).sort(),
    );
  });

  it("are an Object Batch alone where its `collection` links to what is not a Collection", async () => {
    const queryable = emptyQueryable();
    await receive(queryable, objectBatchOfNote);

    expect(await readLinks(queryable, rootsReceivedFrom(alice.link))).toEqual([objectBatchOfNote.link]);
  });

  it("are not the roots of an Object Batch or a Collection that is itself in the Collection of an Object Batch", async () => {
    const queryable = emptyQueryable();
    const [innerObjectBatch, innerCollection] = [objectBatchOf(milk), collectionOf(eggs)];
    const objectBatch = objectBatchOf(innerObjectBatch, innerCollection);
    await receive(queryable, objectBatch);

    expect(await readLinks(queryable, objectBatchesReceivedFrom(alice.link))).toEqual([objectBatch.link]);
    expect(await readLinks(queryable, rootsReceivedFrom(alice.link))).toEqual(
      linksOf([objectBatch, innerObjectBatch, innerCollection]).sort(),
    );
  });

  it("are also a Receipt in the Collection of an Object Batch, which is not among the Receipts received from the identity", async () => {
    const queryable = emptyQueryable();
    const receipt = encodeObject(receiptSchema, { collection: collectionOf(milk) });
    const objectBatch = objectBatchOf(receipt);
    await receive(queryable, objectBatch);

    expect(await readLinks(queryable, rootsReceivedFrom(alice.link))).toEqual(linksOf([objectBatch, receipt]).sort());
    expect(await readLinks(queryable, receiptsReceivedFrom(alice.link))).toEqual([]);
  });
});
