import { CollectionQueryable, FunctionTable, failureSchema, uniformCollectionOf } from "@estoc/collection";
import { ed25519, type Signature } from "@estoc/identity";
import { encodeObject, type Link, LinkValue, linkOf, ObjectValue, objectFormat } from "@estoc/object";
import { heldBlobs, type Rows } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { recordedWrittenObjects, writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import {
  peopleFunctions,
  type VerifiedSignatureData,
  verifiedSignaturesOf,
  verifiedSignaturesOver,
} from "../src/index.ts";
import { publish, signatures, signer } from "./fixtures.ts";

const noteSchema = schema("Note", { text: string() });
const note = encodeObject(noteSchema, { text: "signed" });
const image = new TextEncoder().encode("an image");
const cardSchema = schema("Card", { name: string() });
const card = encodeObject(cardSchema, { name: "signed" });
const misfitNote = objectFormat.encode(new ObjectValue(noteSchema.link, { text: 1 }));
const signedBlobs = [note.bytes, misfitNote, card.bytes, image, ...noteSchema.blobs, ...cardSchema.blobs];

async function signatureBy(fill: number, object: { readonly link: Link<unknown> }): Promise<Signature> {
  const by = signer(ed25519, fill);
  return signatures.sign(object, by, await publish(by, { at: 1_000 }));
}

const rowOf = ({ link, signedIdentity, object, key }: Signature): VerifiedSignatureData => ({
  identifier: new LinkValue(signedIdentity.identity.identifier),
  signedIdentity: new LinkValue(signedIdentity.link),
  signature: new LinkValue(link),
  object: new LinkValue(object),
  key: new LinkValue(key.link),
});

async function queryableHolding(
  roots: readonly Link<unknown>[],
  blobs: readonly Uint8Array[],
): Promise<CollectionQueryable> {
  const queryable = new CollectionQueryable(
    new Store(new BlobsBackend(nodeDatabase())),
    new FunctionTable(peopleFunctions),
  );
  await queryable.store.commit({ roots, blobs: [...blobs, ...signedBlobs, ...signatures.schema.blobs] });
  return queryable;
}

const retargeted = ({ signedIdentity, signature }: Signature, object: Link<unknown>) =>
  encodeObject(signatures.schema, {
    signedIdentity: new LinkValue(signedIdentity.link),
    object: new LinkValue(object as Link<never>),
    signature,
  });

async function readingOf(queryable: CollectionQueryable, collection: Rows<VerifiedSignatureData>) {
  const snapshot = queryable.sourceAt(await queryable.store.snapshot());
  const data: VerifiedSignatureData[] = [];
  for (const row of await snapshot.rowsOf(collection)) data.push(row.data);
  const failedInputs: Link<unknown>[] = [];
  for (const failure of await snapshot.rowsOf(uniformCollectionOf(collection).results.rowsOf(failureSchema)))
    failedInputs.push(failure.data.input.link);
  return { data, failedInputs };
}

describe("the verified signatures over a collection", () => {
  const recordedSignatures = verifiedSignaturesOver(recordedWrittenObjects.linksAt("object"));

  it("hold the identifier that signed, the Signed Identity that signed it, the Signature and what it signs, of each Signature given, whatever it signs", async () => {
    const noteSignature = await signatureBy(31, note);
    const imageSignature = await signatureBy(32, { link: linkOf(image) });
    const queryable = await queryableHolding(
      [noteSignature.link, imageSignature.link],
      [...noteSignature.blobs, ...imageSignature.blobs],
    );
    await queryable.store.commit(writtenObjectsOf([noteSignature.link, imageSignature.link], 1));
    const { data, failedInputs } = await readingOf(queryable, recordedSignatures);
    expect(data).toHaveLength(2);
    expect(data).toEqual(expect.arrayContaining([rowOf(noteSignature), rowOf(imageSignature)]));
    expect(failedInputs).toEqual([]);
  });

  it("hold none of a Signature that is held and not given", async () => {
    const recordedSignature = await signatureBy(34, note);
    const unrecordedSignature = await signatureBy(35, note);
    const queryable = await queryableHolding(
      [recordedSignature.link, unrecordedSignature.link],
      [...recordedSignature.blobs, ...unrecordedSignature.blobs],
    );
    await queryable.store.commit(writtenObjectsOf([recordedSignature.link], 1));
    expect(await readingOf(queryable, recordedSignatures)).toEqual({
      data: [rowOf(recordedSignature)],
      failedInputs: [],
    });
  });

  it("hold none of what the collection gives that is not a Signature, and that is no failure", async () => {
    const recordedSignature = await signatureBy(36, note);
    const queryable = await queryableHolding([recordedSignature.link, linkOf(image)], recordedSignature.blobs);
    await queryable.store.commit(writtenObjectsOf([note.link, linkOf(image), recordedSignature.link], 1));
    expect(await readingOf(queryable, recordedSignatures)).toEqual({
      data: [rowOf(recordedSignature)],
      failedInputs: [],
    });
  });

  it("hold none of a Signature that the identity version it carries does not verify, and fail on it", async () => {
    const imageSignature = await signatureBy(33, { link: linkOf(image) });
    const retargetedSignature = retargeted(imageSignature, note.link);
    const queryable = await queryableHolding(
      [retargetedSignature.link],
      [retargetedSignature.bytes, ...imageSignature.signedIdentity.blobs],
    );
    await queryable.store.commit(writtenObjectsOf([retargetedSignature.link], 1));
    expect(await readingOf(queryable, recordedSignatures)).toEqual({
      data: [],
      failedInputs: [retargetedSignature.link],
    });
  });

  it("hold none of an object given that names the schema of a Signature and does not fit it, and that is no failure", async () => {
    const misfit = objectFormat.encode(new ObjectValue(signatures.schema.link, { object: 1 }));
    const queryable = await queryableHolding([linkOf(misfit)], [misfit]);
    await queryable.store.commit(writtenObjectsOf([linkOf(misfit)], 1));
    expect(await readingOf(queryable, recordedSignatures)).toEqual({ data: [], failedInputs: [] });
  });
});

describe("the verified signatures of a schema", () => {
  const noteSignatures = verifiedSignaturesOf(noteSchema, heldBlobs);

  it("hold the row of each Signature held that signs an object that fits the schema", async () => {
    const noteSignature = await signatureBy(37, note);
    const cardSignature = await signatureBy(37, card);
    const imageSignature = await signatureBy(37, { link: linkOf(image) });
    const queryable = await queryableHolding(
      [noteSignature.link, cardSignature.link, imageSignature.link],
      [...noteSignature.blobs, ...cardSignature.blobs, ...imageSignature.blobs],
    );
    expect(await readingOf(queryable, noteSignatures)).toEqual({ data: [rowOf(noteSignature)], failedInputs: [] });
  });

  it("hold none of a Signature over such an object that is held and that the collection does not give", async () => {
    const recordedSignature = await signatureBy(40, note);
    const unrecordedSignature = await signatureBy(41, note);
    const queryable = await queryableHolding(
      [recordedSignature.link, unrecordedSignature.link],
      [...recordedSignature.blobs, ...unrecordedSignature.blobs],
    );
    await queryable.store.commit(writtenObjectsOf([recordedSignature.link], 1));
    const recordedNoteSignatures = verifiedSignaturesOf(noteSchema, recordedWrittenObjects.linksAt("object"));
    expect(await readingOf(queryable, recordedNoteSignatures)).toEqual({
      data: [rowOf(recordedSignature)],
      failedInputs: [],
    });
  });

  it("fail on a Signature over such an object that does not verify", async () => {
    const cardSignature = await signatureBy(38, card);
    const retargetedSignature = retargeted(cardSignature, note.link);
    const queryable = await queryableHolding(
      [retargetedSignature.link],
      [retargetedSignature.bytes, ...cardSignature.signedIdentity.blobs],
    );
    expect(await readingOf(queryable, noteSignatures)).toEqual({ data: [], failedInputs: [retargetedSignature.link] });
  });

  it.each([
    ["an object of another schema", card.link],
    ["an object that names the schema and does not fit it", linkOf(misfitNote)],
    ["what is not an object", linkOf(image)],
  ])("do not fail on a Signature over %s that would not verify", async (_, object) => {
    const noteSignature = await signatureBy(39, note);
    const retargetedSignature = retargeted(noteSignature, object);
    const queryable = await queryableHolding(
      [retargetedSignature.link],
      [retargetedSignature.bytes, ...noteSignature.signedIdentity.blobs],
    );
    expect(await readingOf(queryable, noteSignatures)).toEqual({ data: [], failedInputs: [] });
  });

  it("hold none of a Signature that verifies and signs an object that names the schema and does not fit it", async () => {
    const misfitSignature = await signatureBy(42, { link: linkOf(misfitNote) });
    const queryable = await queryableHolding([misfitSignature.link], misfitSignature.blobs);
    expect(await readingOf(queryable, noteSignatures)).toEqual({ data: [], failedInputs: [] });
  });

  it("hold none of a Signature that does not fit its schema, whatever it signs, and that is no failure", async () => {
    const misfit = objectFormat.encode(new ObjectValue(signatures.schema.link, { object: 1 }));
    const queryable = await queryableHolding([linkOf(misfit)], [misfit]);
    expect(await readingOf(queryable, noteSignatures)).toEqual({ data: [], failedInputs: [] });
  });
});
