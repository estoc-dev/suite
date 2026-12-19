import { ed25519, identityKit, SoftwareSigner } from "@estoc/identity";
import { Blob, digestOf, type Link, LinkValue, ObjectValue, objectFormat } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { recordedIdentityVersions } from "../src/recorded-identity-versions.ts";
import { dataIn, memoryQueryable } from "./fixtures.ts";

const { keys, signedIdentities, publish } = identityKit;
const signer = (fill: number) => SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(fill));

async function queryableRecording(
  recordedLinks: readonly Link<unknown>[],
  roots: readonly Link<unknown>[],
  blobs: readonly Blob[],
): Promise<Queryable> {
  const queryable = memoryQueryable();
  await queryable.store.commit({ roots, blobs: [...blobs, ...signedIdentities.schema.blobs] });
  await queryable.store.commit(writtenObjectsOf(recordedLinks, 1));
  return queryable;
}

describe("the recorded identity versions", () => {
  it("hold the identifier and the link of a Signed Identity that a Written Object among the records links to, and none of one that is held and not recorded", async () => {
    const recordedVersion = await publish(signer(61), { at: 1_000 });
    const unrecordedVersion = await publish(signer(62), { at: 1_000 });
    const queryable = await queryableRecording(
      [recordedVersion.link],
      [recordedVersion.link, unrecordedVersion.link],
      [...recordedVersion.blobs, ...unrecordedVersion.blobs],
    );
    expect(await dataIn(queryable, recordedIdentityVersions)).toEqual([
      {
        identifier: new LinkValue(recordedVersion.identity.identifier),
        signedIdentity: new LinkValue(recordedVersion.link),
      },
    ]);
  });

  it("hold none of what was written that is not a Signed Identity", async () => {
    const rootKey = keys.encode(signer(63).publicKey);
    const queryable = await queryableRecording([rootKey.link], [rootKey.link], rootKey.blobs);
    expect(await dataIn(queryable, recordedIdentityVersions)).toEqual([]);
  });

  it("hold none of a Signed Identity written that another key signed", async () => {
    const { identity, blobs } = await publish(signer(64), { at: 1_000 });
    const forgedBlob = new Blob(
      objectFormat.encode(
        new ObjectValue(signedIdentities.schema.link, {
          identity: new LinkValue(identity.link),
          signature: await signer(65).sign(digestOf(identity.link)),
        }),
      ),
    );
    const queryable = await queryableRecording([forgedBlob.link], [forgedBlob.link], [forgedBlob, ...blobs]);
    expect(await dataIn(queryable, recordedIdentityVersions)).toEqual([]);
  });
});
