import { signatureSchema } from "@estoc/identity";
import {
  DecodedObject,
  decodeBlob,
  ExtendedScope,
  encodeObject,
  ObjectValue,
  objectFormat,
  Reference,
  type Scope,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { wrappedStoreOf } from "../../record/test/stores.ts";
import { recordedSignatures } from "../src/recorded-signatures.ts";
import { dataIn, memoryQueryable } from "./fixtures.ts";

const noBlobs: Scope = { get: async () => undefined };

const noteSchema = schema("Note", { text: string() });
const note = encodeObject(noteSchema, { text: "signed" });
const signer = encodeObject(noteSchema, { text: "signer" });
const signature = encodeObject(signatureSchema, {
  signedIdentity: Reference.fromBlob(signer),
  object: Reference.fromBlob(note),
  signature: new Uint8Array(64),
});
async function queryableHolding(): Promise<Queryable> {
  const queryable = memoryQueryable();
  await wrappedStoreOf(queryable.store).commit({ roots: [signature] });
  return queryable;
}

describe("the recorded signatures", () => {
  it("are those that a Written Object among the records links to, each once however often it was written", async () => {
    const queryable = await queryableHolding();
    await queryable.store.commit({ roots: writtenObjectsOf([signature], 1) });
    await queryable.store.commit({ roots: writtenObjectsOf([signature], 2) });
    expect(await dataIn(queryable, recordedSignatures)).toEqual([
      { object: Reference.fromBlob(note), signature: Reference.fromBlob(signature) },
    ]);
  });

  it("are none of a signature that is held and not recorded", async () => {
    const queryable = await queryableHolding();
    await queryable.store.commit({ roots: writtenObjectsOf([note], 1) });
    expect(await dataIn(queryable, recordedSignatures)).toEqual([]);
  });

  it("are none of what was written that is not a Signature", async () => {
    const image = decodeBlob(new TextEncoder().encode("an image"));
    const queryable = await queryableHolding();
    await queryable.store.commit({ roots: writtenObjectsOf([note, image], 1) });
    expect(await dataIn(queryable, recordedSignatures)).toEqual([]);
  });

  it("are none of a Signature written that does not fit its schema", async () => {
    const misfit = new TaggedObject(
      new DecodedObject(objectFormat.encode(new ObjectValue(signatureSchema.link, { object: 1 }))),
      new ExtendedScope(noBlobs, [signatureSchema, schemaRoot]),
    );
    const queryable = await queryableHolding();
    await queryable.store.commit({ roots: writtenObjectsOf([signature, misfit], 1) });
    expect(await dataIn(queryable, recordedSignatures)).toHaveLength(1);
  });
});
