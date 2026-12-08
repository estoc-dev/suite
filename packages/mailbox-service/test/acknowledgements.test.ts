import type { CollectionQueryable } from "@estoc/collection";
import { ed25519 } from "@estoc/identity";
import { encodeObject, type Link, LinkValue, linkOf, ObjectValue, objectFormat } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { acknowledgementSchema, acknowledgements } from "../src/index.ts";
import { actorOf, dataOf, memoryQueryable, signatures, signer, unverifiedSignatureOver } from "./fixtures.ts";

const noteSchema = schema("Note", { text: string() });
const acceptance = encodeObject(noteSchema, { text: "an acceptance" });
const acknowledgement = encodeObject(acknowledgementSchema, { acceptance: new LinkValue(acceptance.link), at: 5_000 });
const misfit = objectFormat.encode(new ObjectValue(acknowledgementSchema.link, { at: 5_000 }));
const signedBlobs = [
  acceptance.bytes,
  acknowledgement.bytes,
  misfit,
  ...noteSchema.blobs,
  ...acknowledgementSchema.blobs,
  ...signatures.schema.blobs,
];

interface HeldSignature {
  readonly link: Link<unknown>;
  readonly blobs: readonly Uint8Array[];
}

async function queryableRecording(
  recordedSignatures: readonly HeldSignature[],
  unrecordedSignatures: readonly HeldSignature[] = [],
): Promise<CollectionQueryable> {
  const queryable = memoryQueryable();
  const all = [...recordedSignatures, ...unrecordedSignatures];
  await queryable.store.commit({
    roots: all.map(({ link }) => link),
    blobs: [...all.flatMap(({ blobs }) => blobs), ...signedBlobs],
  });
  await queryable.store.commit(
    writtenObjectsOf(
      recordedSignatures.map(({ link }) => link),
      1,
    ),
  );
  return queryable;
}

const acknowledgementsIn = async (queryable: CollectionQueryable) =>
  dataOf(acknowledgements.boundTo(queryable.collectionOf(await queryable.store.snapshot())));

describe("the acknowledgements", () => {
  it("hold the acceptance and the Signature of an Acknowledgement that was signed and recorded, and none of a Signature recorded over anything else", async () => {
    const actor = await actorOf(signer(ed25519, 51));
    const [acknowledgementSignature, noteSignature] = [await actor.sign(acknowledgement), await actor.sign(acceptance)];
    const queryable = await queryableRecording([acknowledgementSignature, noteSignature]);
    expect(await acknowledgementsIn(queryable)).toEqual([
      { acceptance: new LinkValue(acceptance.link), acknowledgement: new LinkValue(acknowledgementSignature.link) },
    ]);
  });

  it("hold none of a Signature over an Acknowledgement that is held and not recorded", async () => {
    const unrecordedSignature = await (await actorOf(signer(ed25519, 52))).sign(acknowledgement);
    const queryable = await queryableRecording([], [unrecordedSignature]);
    expect(await acknowledgementsIn(queryable)).toEqual([]);
  });

  it("hold none of an Acknowledgement signed that does not fit its schema", async () => {
    const misfitSignature = await (await actorOf(signer(ed25519, 53))).sign({ link: linkOf(misfit) });
    const queryable = await queryableRecording([misfitSignature]);
    expect(await acknowledgementsIn(queryable)).toEqual([]);
  });

  it("hold none of a Signature recorded over an Acknowledgement that does not verify", async () => {
    const unverifiedSignature = await unverifiedSignatureOver(acknowledgement.link, signer(ed25519, 54));
    const queryable = await queryableRecording([unverifiedSignature]);
    expect(await acknowledgementsIn(queryable)).toEqual([]);
  });
});
