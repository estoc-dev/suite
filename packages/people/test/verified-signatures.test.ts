import { ed25519, type Signature } from "@estoc/identity";
import {
  type Blob,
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
import {
  blobType,
  FunctionTable,
  heldBlobs,
  inputOf,
  type Queryable,
  QueryableSnapshot,
  type RowQuery,
} from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { recordedWrittenObjects, writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import {
  peopleFunctions,
  type VerifiedSignatureData,
  type verifiedSignatureSchema,
  verifiedSignaturesOf,
  verifiedSignaturesOver,
} from "../src/index.ts";
import { publish, signatures, signer } from "./fixtures.ts";

const noteSchema = schema("Note", { text: string() });
const note = encodeObject(noteSchema, { text: "signed" });
const image = decodeBlob(new TextEncoder().encode("an image"));
const cardSchema = schema("Card", { name: string() });
const card = encodeObject(cardSchema, { name: "signed" });
const misfitNote = new TaggedObject(
  new DecodedObject(objectFormat.encode(new ObjectValue(noteSchema.link, { text: 1 }))),
  await emptyScope.readExtended([noteSchema, schemaRoot]),
);
const misfitSignature = new TaggedObject(
  new DecodedObject(objectFormat.encode(new ObjectValue(signatures.schema.link, { object: 1 }))),
  await emptyScope.readExtended([signatures.schema, schemaRoot]),
);

async function signatureBy(fill: number, object: Blob): Promise<Signature> {
  const by = signer(ed25519, fill);
  return signatures.sign(object, by, await publish(by, { at: 1_000 }));
}

const rowOf = ({ object, signedIdentity }: Signature, signedObject: Blob): VerifiedSignatureData => ({
  identifier: new LinkValue(signedIdentity.identity.root.link),
  signedIdentity: new LinkValue(signedIdentity.link),
  signature: new LinkValue(object.link),
  object: new LinkValue(signedObject.link),
});

async function queryableHolding(roots: readonly TaggedObject[]): Promise<Queryable> {
  const queryable = new TableQueryable(
    new Store(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(peopleFunctions),
  );
  await queryable.store.commit({ roots, at: 0 });
  return queryable;
}

const retargetSignature = ({ signedIdentity, signature }: Signature, object: Blob) =>
  encodeObject(signatures.schema, { signedIdentity: signedIdentity.object, object, signature });

async function readingOf(queryable: Queryable, rows: RowQuery<typeof verifiedSignatureSchema>) {
  const snapshot = new QueryableSnapshot(queryable, await queryable.store.readHead());
  const data: VerifiedSignatureData[] = [];
  for (const row of await readRows(snapshot, rows)) data.push(row.data);
  return data;
}

describe("the verified signatures over links", () => {
  const recordedSignatures = verifiedSignaturesOver(recordedWrittenObjects.blobsLinkedAt("object"));

  it("hold the identifier that signed, the Signature, the Signed Identity it carries and what it signs, of each Signature given, whatever it signs", async () => {
    const noteSignature = await signatureBy(31, note);
    const imageSignature = await signatureBy(32, image);
    const queryable = await queryableHolding([noteSignature.object, imageSignature.object]);
    await queryable.store.commit({ roots: writtenObjectsOf([noteSignature.object, imageSignature.object], 1), at: 0 });
    const data = await readingOf(queryable, recordedSignatures);
    expect(data).toHaveLength(2);
    expect(data).toEqual(expect.arrayContaining([rowOf(noteSignature, note), rowOf(imageSignature, image)]));
  });

  it("hold none of a Signature that is held and not given", async () => {
    const recordedSignature = await signatureBy(34, note);
    const unrecordedSignature = await signatureBy(35, note);
    const queryable = await queryableHolding([recordedSignature.object, unrecordedSignature.object]);
    await queryable.store.commit({ roots: writtenObjectsOf([recordedSignature.object], 1), at: 0 });
    expect(await readingOf(queryable, recordedSignatures)).toEqual([rowOf(recordedSignature, note)]);
  });

  it("hold none of what the links give that is not a Signature", async () => {
    const recordedSignature = await signatureBy(36, note);
    const queryable = await queryableHolding([recordedSignature.object]);
    await queryable.store.commit({ roots: writtenObjectsOf([note, image, recordedSignature.object], 1), at: 0 });
    expect(await readingOf(queryable, recordedSignatures)).toEqual([rowOf(recordedSignature, note)]);
  });

  it("hold none of a Signature that the identity version it carries does not verify", async () => {
    const imageSignature = await signatureBy(33, image);
    const retargetedSignature = retargetSignature(imageSignature, note);
    const queryable = await queryableHolding([retargetedSignature]);
    await queryable.store.commit({ roots: writtenObjectsOf([retargetedSignature], 1), at: 0 });
    expect(await readingOf(queryable, recordedSignatures)).toEqual([]);
  });

  it("hold none of an object given that names the schema of a Signature and does not fit it", async () => {
    const queryable = await queryableHolding([misfitSignature]);
    await queryable.store.commit({ roots: writtenObjectsOf([misfitSignature], 1), at: 0 });
    expect(await readingOf(queryable, recordedSignatures)).toEqual([]);
  });
});

describe("the verified signatures of a schema", () => {
  const noteSignatures = verifiedSignaturesOf(noteSchema, heldBlobs);

  it("hold the row of each Signature held that signs an object that fits the schema", async () => {
    const noteSignature = await signatureBy(37, note);
    const cardSignature = await signatureBy(37, card);
    const imageSignature = await signatureBy(37, image);
    const queryable = await queryableHolding([noteSignature.object, cardSignature.object, imageSignature.object]);
    expect(await readingOf(queryable, noteSignatures)).toEqual([rowOf(noteSignature, note)]);
  });

  it("hold the row of a Signature that is read of its closure, in which not every blob is an object, in one step or in two", async () => {
    const noteSignature = await signatureBy(43, note);
    const queryable = await queryableHolding([noteSignature.object]);
    const signatureClosure = heldBlobs.rowsOf(signatures.schema).closure();
    const inOneStep = await readingOf(queryable, verifiedSignaturesOf(noteSchema, signatureClosure));
    expect(inOneStep).toEqual([rowOf(noteSignature, note)]);

    const snapshot = new QueryableSnapshot(queryable, await queryable.store.readHead());
    const rowsInTwoSteps = await readRows(
      queryable.readsOf(snapshot.bind(signatureClosure)),
      verifiedSignaturesOf(noteSchema, inputOf(blobType)),
    );
    expect(rowsInTwoSteps.map(({ data }) => data)).toEqual(inOneStep);
  });

  it("hold none of a Signature over such an object that is held and that the links do not give", async () => {
    const recordedSignature = await signatureBy(40, note);
    const unrecordedSignature = await signatureBy(41, note);
    const queryable = await queryableHolding([recordedSignature.object, unrecordedSignature.object]);
    await queryable.store.commit({ roots: writtenObjectsOf([recordedSignature.object], 1), at: 0 });
    const recordedNoteSignatures = verifiedSignaturesOf(noteSchema, recordedWrittenObjects.blobsLinkedAt("object"));
    expect(await readingOf(queryable, recordedNoteSignatures)).toEqual([rowOf(recordedSignature, note)]);
  });

  it("hold none of a Signature over such an object that does not verify", async () => {
    const cardSignature = await signatureBy(38, card);
    const retargetedSignature = retargetSignature(cardSignature, note);
    const queryable = await queryableHolding([retargetedSignature]);
    expect(await readingOf(queryable, noteSignatures)).toEqual([]);
  });

  it.each([
    ["an object of another schema", card],
    ["an object that names the schema and does not fit it", misfitNote],
    ["what is not an object", image],
  ])("hold none of a Signature over %s, which would not verify", async (_, object) => {
    const noteSignature = await signatureBy(39, note);
    const retargetedSignature = retargetSignature(noteSignature, object);
    const queryable = await queryableHolding([retargetedSignature]);
    expect(await readingOf(queryable, noteSignatures)).toEqual([]);
  });

  it("hold none of a Signature that verifies and signs an object that names the schema and does not fit it", async () => {
    const signatureOverMisfit = await signatureBy(42, misfitNote);
    const queryable = await queryableHolding([signatureOverMisfit.object]);
    expect(await readingOf(queryable, noteSignatures)).toEqual([]);
  });

  it("hold none of a Signature that does not fit its schema, whatever it signs", async () => {
    const queryable = await queryableHolding([misfitSignature]);
    expect(await readingOf(queryable, noteSignatures)).toEqual([]);
  });
});
