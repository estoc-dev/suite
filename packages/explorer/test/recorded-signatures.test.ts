import { identitySchema, signatureSchema } from "@estoc/identity";
import { signedObjectSchema, signObjectSchema } from "@estoc/keyring";
import {
  DecodedObject,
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
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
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
const request = encodeObject(signObjectSchema, { identity, object: note });
const signedObject = encodeObject(signedObjectSchema, { request, signature });

async function queryableHolding(): Promise<Queryable> {
  const queryable = memoryQueryable();
  await queryable.store.commit([signature]);
  return queryable;
}

describe("the recorded signatures", () => {
  it("are those that a Signed Object among the roots links to", async () => {
    const queryable = await queryableHolding();
    await queryable.store.commit([signedObject]);
    expect(await dataIn(queryable, recordedSignatures)).toEqual([
      { object: new LinkValue(note.link), signature: new LinkValue(signature.link) },
    ]);
  });

  it("are none of a signature that is held, or recorded as written, and that no Signed Object is of", async () => {
    const queryable = await queryableHolding();
    await queryable.store.commit([request, ...writtenObjectsOf([signature], 1)]);
    expect(await dataIn(queryable, recordedSignatures)).toEqual([]);
  });

  it("are none of what a Signed Object links to that is not a Signature", async () => {
    const queryable = await queryableHolding();
    await queryable.store.commit([encodeObjectLinkingAnywhere(signedObjectSchema, { request, signature: note })]);
    expect(await dataIn(queryable, recordedSignatures)).toEqual([]);
  });

  it("are none of a Signature in a Signed Object that does not fit its schema", async () => {
    const misfit = new TaggedObject(
      new DecodedObject(objectFormat.encode(new ObjectValue(signatureSchema.link, { object: 1 }))),
      await emptyScope.readExtended([signatureSchema, schemaRoot]),
    );
    const queryable = await queryableHolding();
    await queryable.store.commit([
      signedObject,
      encodeObjectLinkingAnywhere(signedObjectSchema, { request, signature: misfit }),
    ]);
    expect(await dataIn(queryable, recordedSignatures)).toHaveLength(1);
  });
});
