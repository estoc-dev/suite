import { identitySchema, signatureSchema } from "@estoc/identity";
import {
  DecodedObject,
  decodeBlob,
  emptyScope,
  encodeObject,
  LinkValue,
  ObjectValue,
  objectFormat,
  schemaRoot,
  TaggedObject,
} from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { recordedSignatures } from "../src/recorded-signatures.ts";
import { dataIn, memoryQueryable } from "./fixtures.ts";

const noteSchema = schema("Note", { text: string() });
const note = encodeObject(noteSchema, { text: "signed" });
const identity = encodeObject(identitySchema, { key: encodeObject(noteSchema, { text: "key" }) });
const signature = encodeObject(signatureSchema, {
  identity,
  object: note,
  signature: new Uint8Array(64),
});
async function queryableHolding(): Promise<Queryable> {
  const queryable = memoryQueryable();
  await queryable.store.commit({ roots: [signature], at: 0 });
  return queryable;
}

describe("the recorded signatures", () => {
  it("are those that a Written Object among the roots links to, each once however often it was written", async () => {
    const queryable = await queryableHolding();
    await queryable.store.commit({ roots: writtenObjectsOf([signature], 1), at: 0 });
    await queryable.store.commit({ roots: writtenObjectsOf([signature], 2), at: 0 });
    expect(await dataIn(queryable, recordedSignatures)).toEqual([
      { object: new LinkValue(note.link), signature: new LinkValue(signature.link) },
    ]);
  });

  it("are none of a signature that is held and not recorded", async () => {
    const queryable = await queryableHolding();
    await queryable.store.commit({ roots: writtenObjectsOf([note], 1), at: 0 });
    expect(await dataIn(queryable, recordedSignatures)).toEqual([]);
  });

  it("are none of what was written that is not a Signature", async () => {
    const image = decodeBlob(new TextEncoder().encode("an image"));
    const queryable = await queryableHolding();
    await queryable.store.commit({ roots: writtenObjectsOf([note, image], 1), at: 0 });
    expect(await dataIn(queryable, recordedSignatures)).toEqual([]);
  });

  it("are none of a Signature written that does not fit its schema", async () => {
    const misfit = new TaggedObject(
      new DecodedObject(objectFormat.encode(new ObjectValue(signatureSchema.link, { object: 1 }))),
      await emptyScope.readExtended([signatureSchema, schemaRoot]),
    );
    const queryable = await queryableHolding();
    await queryable.store.commit({ roots: writtenObjectsOf([signature, misfit], 1), at: 0 });
    expect(await dataIn(queryable, recordedSignatures)).toHaveLength(1);
  });
});
