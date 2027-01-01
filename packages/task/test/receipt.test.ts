import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { Collection, encodeCollection } from "@estoc/collection";
import { identitySchema } from "@estoc/identity";
import { type Blob, decodeBlob, encodeObject, readReachedBlobs, type TaggedObject } from "@estoc/object";
import { link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { TableQueryable } from "@estoc/table-queryable";
import { describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readLinks } from "../../query/test/links-read.ts";
import { memoryDatabase } from "../../store/test/databases.ts";
import { objectsReceivedFrom, receiptSchema, receiptsReceivedFrom, writtenObjectsOf } from "../src/index.ts";
import { hostAt, receiveBundle } from "./hosts.ts";

const utf8 = (text: string) => decodeBlob(new TextEncoder().encode(text));
const alice = encodeObject(identitySchema, { key: utf8("the key of Alice") });
const bob = encodeObject(identitySchema, { key: utf8("the key of Bob") });
const noteSchema = schema("Note", { text: string() });
const coverSchema = schema("Cover", { enclosed: link() });
const collectionOf = (...roots: readonly Blob[]) => encodeCollection(new Collection(roots));
const encodeReceiptOfNote = (text: string) =>
  encodeObject(receiptSchema, { collection: collectionOf(encodeObject(noteSchema, { text })) });
const bundleOf = async (root: TaggedObject) => decodeBundle(encodeBundle(root.link, await readReachedBlobs(root)));
const emptyQueryable = () => new TableQueryable(new Store(new BlobsBackend(memoryDatabase())), memoryDatabase());

describe("the Receipts received from an identity", () => {
  const [receipt, otherReceipt] = [encodeReceiptOfNote("milk"), encodeReceiptOfNote("eggs")];

  it("are each Receipt that the identity handed over, which tell the Collections that they are of", async () => {
    const queryable = emptyQueryable();
    await receiveBundle(hostAt(queryable), await bundleOf(receipt), { from: bob });
    await receiveBundle(hostAt(queryable), await bundleOf(otherReceipt), { from: bob });

    expect(await readLinks(queryable, receiptsReceivedFrom(bob.link))).toEqual(
      [receipt.link, otherReceipt.link].sort(),
    );
    expect(await readLinks(queryable, receiptsReceivedFrom(bob.link).blobsLinkedAt("collection"))).toEqual(
      [receipt, otherReceipt].map(({ data }) => data.collection.link).sort(),
    );
  });

  it("are not a Receipt that only another identity or no one known handed over, or that was only written here", async () => {
    const queryable = emptyQueryable();
    await receiveBundle(hostAt(queryable), await bundleOf(receipt), { from: alice });
    await receiveBundle(hostAt(queryable), await bundleOf(receipt));
    await queryable.store.commit({ roots: writtenObjectsOf([receipt], 0), at: 0 });

    expect(await readLinks(queryable, receiptsReceivedFrom(bob.link))).toEqual([]);
    expect(await readLinks(queryable, receiptsReceivedFrom(alice.link))).toEqual([receipt.link]);
  });

  it.each([
    ["an object handed over links to", encodeObject(coverSchema, { enclosed: receipt })],
    ["is a root of a Collection handed over", collectionOf(receipt, encodeObject(noteSchema, { text: "bread" }))],
  ])("are not a Receipt that %s", async (_, handedObject) => {
    const queryable = emptyQueryable();
    await receiveBundle(hostAt(queryable), await bundleOf(handedObject), { from: bob });

    expect(await queryable.store.get(receipt.link)).toMatchObject({ bytes: receipt.bytes });
    expect(await readLinks(queryable, objectsReceivedFrom(bob.link))).toEqual([handedObject.link]);
    expect(await readLinks(queryable, receiptsReceivedFrom(bob.link))).toEqual([]);
  });

  it("are not a Receipt whose `collection` links to what is not a Collection", async () => {
    const queryable = emptyQueryable();
    const receiptOfNote = encodeObjectLinkingAnywhere(receiptSchema, {
      collection: encodeObject(noteSchema, { text: "bread" }),
    });
    await receiveBundle(hostAt(queryable), await bundleOf(receipt), { from: bob });
    await receiveBundle(hostAt(queryable), await bundleOf(receiptOfNote), { from: bob });

    expect(await readLinks(queryable, objectsReceivedFrom(bob.link))).toEqual(
      [receipt.link, receiptOfNote.link].sort(),
    );
    expect(await readLinks(queryable, receiptsReceivedFrom(bob.link))).toEqual([receipt.link]);
  });
});
