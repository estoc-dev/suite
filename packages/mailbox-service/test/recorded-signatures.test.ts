import { signatureSchema } from "@estoc/identity";
import { Bytes, encodeObject, type Link, LinkValue, ObjectValue, objectFormat } from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { recordedSignatures } from "../src/index.ts";
import { dataOf, memoryQueryable } from "./fixtures.ts";

const noteSchema = schema("Note", { text: string() });
const note = encodeObject(noteSchema, { text: "signed" });
const signer = encodeObject(noteSchema, { text: "signer" });
const signature = encodeObject(signatureSchema, {
  signedIdentity: new LinkValue(signer.link),
  object: new LinkValue(note.link as Link<never>),
  signature: new Uint8Array(64),
});
const blobs = [signature, note, signer, ...signatureSchema.blobs, ...noteSchema.blobs];

async function queryableHolding(more: readonly Bytes<unknown>[] = []): Promise<Queryable> {
  const queryable = memoryQueryable();
  await queryable.store.commit({
    roots: [signature.link, ...more.map(({ link }) => link)],
    blobs: [...blobs, ...more],
  });
  return queryable;
}

describe("the recorded signatures", () => {
  it("are those that a Written Object among the records links to, each once however often it was written", async () => {
    const queryable = await queryableHolding();
    await queryable.store.commit(writtenObjectsOf([signature.link], 1));
    await queryable.store.commit(writtenObjectsOf([signature.link], 2));
    expect(
      await dataOf(new QueryableSnapshot(queryable, await queryable.store.snapshot()), recordedSignatures),
    ).toEqual([{ object: new LinkValue(note.link), signature: new LinkValue(signature.link) }]);
  });

  it("are none of a signature that is held and not recorded", async () => {
    const queryable = await queryableHolding();
    await queryable.store.commit(writtenObjectsOf([note.link], 1));
    expect(
      await dataOf(new QueryableSnapshot(queryable, await queryable.store.snapshot()), recordedSignatures),
    ).toEqual([]);
  });

  it("are none of what was written that is not a Signature", async () => {
    const image = new Bytes(new TextEncoder().encode("an image"));
    const queryable = await queryableHolding([image]);
    await queryable.store.commit(writtenObjectsOf([note.link, image.link], 1));
    expect(
      await dataOf(new QueryableSnapshot(queryable, await queryable.store.snapshot()), recordedSignatures),
    ).toEqual([]);
  });

  it("are none of a Signature written that does not fit its schema", async () => {
    const misfit = new Bytes(objectFormat.encode(new ObjectValue(signatureSchema.link, { object: 1 })));
    const queryable = await queryableHolding([misfit]);
    await queryable.store.commit(writtenObjectsOf([signature.link, misfit.link], 1));
    expect(
      await dataOf(new QueryableSnapshot(queryable, await queryable.store.snapshot()), recordedSignatures),
    ).toHaveLength(1);
  });
});
