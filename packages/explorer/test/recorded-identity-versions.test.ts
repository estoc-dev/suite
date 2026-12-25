import { ed25519, identityKit, SigningText, SoftwareSigner } from "@estoc/identity";
import { type Blob, DecodedObject, ObjectValue, objectFormat, Reference, type TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { publish } from "../../identity/test/fixtures.ts";
import { objectLinkingTo } from "../../people/test/fixtures.ts";
import { wrappedStoreOf } from "../../record/test/stores.ts";
import { recordedIdentityVersions } from "../src/recorded-identity-versions.ts";
import { dataIn, memoryQueryable } from "./fixtures.ts";

const { keys, signedIdentities } = identityKit;
const signer = (fill: number) => SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(fill));

async function queryableRecording(
  recordedObjects: readonly Blob[],
  roots: readonly TaggedObject[] = [],
): Promise<Queryable> {
  const queryable = memoryQueryable();
  await wrappedStoreOf(queryable.store).commit({ roots });
  await queryable.store.commit({ roots: writtenObjectsOf(recordedObjects, 1) });
  return queryable;
}

describe("the recorded identity versions", () => {
  it("hold the identifier and the link of a Signed Identity that a Written Object among the records links to, and none of one that is held and not recorded", async () => {
    const recordedVersion = await publish(signer(61), { at: 1_000 });
    const unrecordedVersion = await publish(signer(62), { at: 1_000 });
    const queryable = await queryableRecording([recordedVersion.object], [unrecordedVersion.object]);
    expect(await dataIn(queryable, recordedIdentityVersions)).toEqual([
      {
        identifier: Reference.fromBlob(recordedVersion.identity.root.object),
        signedIdentity: Reference.fromBlob(recordedVersion.object),
      },
    ]);
  });

  it("hold none of what was written that is not a Signed Identity", async () => {
    const rootKey = keys.encode(signer(63).publicKey);
    const queryable = await queryableRecording([rootKey.object]);
    expect(await dataIn(queryable, recordedIdentityVersions)).toEqual([]);
  });

  it("hold none of a Signed Identity written that another key signed", async () => {
    const { identity } = await publish(signer(64), { at: 1_000 });
    const forged = await objectLinkingTo(
      new DecodedObject(
        objectFormat.encode(
          new ObjectValue(signedIdentities.schema.link, {
            identity: Reference.fromBlob(identity.object),
            signature: await signer(65).sign(SigningText.fromIdentity(identity.link)),
          }),
        ),
      ),
      signedIdentities.schema,
      identity.object,
    );
    const queryable = await queryableRecording([forged]);
    expect(await dataIn(queryable, recordedIdentityVersions)).toEqual([]);
  });
});
