import { signatureSchema } from "@estoc/identity";
import { encodeObject, type Link, LinkValue, linkOf, ObjectValue, objectFormat } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { failureSchema, type Store, writtenObjectsOf } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { recordedSignatures } from "../src/index.ts";
import { dataOf, memoryStore } from "./fixtures.ts";

const noteSchema = schema("Note", { text: string() });
const note = encodeObject(noteSchema, { text: "signed" });
const signer = encodeObject(noteSchema, { text: "signer" });
const signature = encodeObject(signatureSchema, {
  signedIdentity: new LinkValue(signer.link),
  object: new LinkValue(note.link as Link<never>),
  signature: new Uint8Array(64),
});
const blobs = [signature.bytes, note.bytes, signer.bytes, ...signatureSchema.blobs, ...noteSchema.blobs];

async function storeHolding(more: readonly Uint8Array[] = []): Promise<Store> {
  const store = memoryStore();
  await store.commit({ roots: [signature.link, ...more.map(linkOf)], blobs: [...blobs, ...more] });
  return store;
}

const failuresIn = async (store: Store) =>
  dataOf(recordedSignatures.results.rowsOf(failureSchema).boundTo(await store.snapshot()));

describe("the recorded signatures", () => {
  it("are those that a Written Object among the records links to, each once however often it was written", async () => {
    const store = await storeHolding();
    await store.commit(writtenObjectsOf([signature.link], 1));
    await store.commit(writtenObjectsOf([signature.link], 2));
    expect(await dataOf(recordedSignatures.boundTo(await store.snapshot()))).toEqual([
      { object: new LinkValue(note.link), signature: new LinkValue(signature.link) },
    ]);
    expect(await failuresIn(store)).toEqual([]);
  });

  it("are none of a signature that is held and not recorded", async () => {
    const store = await storeHolding();
    await store.commit(writtenObjectsOf([note.link], 1));
    expect(await dataOf(recordedSignatures.boundTo(await store.snapshot()))).toEqual([]);
  });

  it("are none of what was written that is not a Signature, and that is no failure", async () => {
    const image = new TextEncoder().encode("an image");
    const store = await storeHolding([image]);
    await store.commit(writtenObjectsOf([note.link, linkOf(image)], 1));
    expect(await dataOf(recordedSignatures.boundTo(await store.snapshot()))).toEqual([]);
    expect(await failuresIn(store)).toEqual([]);
  });

  it("are none of a Signature written that does not fit its schema, and that is no failure", async () => {
    const misfit = objectFormat.encode(new ObjectValue(signatureSchema.link, { object: 1 }));
    const store = await storeHolding([misfit]);
    await store.commit(writtenObjectsOf([signature.link, linkOf(misfit)], 1));
    expect(await dataOf(recordedSignatures.boundTo(await store.snapshot()))).toHaveLength(1);
    expect(await failuresIn(store)).toEqual([]);
  });
});
