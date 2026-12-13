import { ed25519 } from "@estoc/identity";
import { Bytes, digestOf, type Link, LinkValue, ObjectValue, objectFormat } from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
import { writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { recordedIdentityVersions } from "../src/index.ts";
import { dataOf, keys, memoryQueryable, publish, signedIdentities, signer } from "./fixtures.ts";

async function queryableRecording(
  recordedLinks: readonly Link<unknown>[],
  roots: readonly Link<unknown>[],
  blobs: readonly Bytes<unknown>[],
): Promise<Queryable> {
  const queryable = memoryQueryable();
  await queryable.store.commit({ roots, blobs: [...blobs, ...signedIdentities.schema.blobs] });
  await queryable.store.commit(writtenObjectsOf(recordedLinks, 1));
  return queryable;
}

const recordedIdentityVersionsIn = async (queryable: Queryable) =>
  dataOf(new QueryableSnapshot(queryable, await queryable.store.snapshot()), recordedIdentityVersions);

describe("the recorded identity versions", () => {
  it("hold the identifier and the link of a Signed Identity that a Written Object among the records links to, and none of one that is held and not recorded", async () => {
    const recordedVersion = await publish(signer(ed25519, 61), { at: 1_000 });
    const unrecordedVersion = await publish(signer(ed25519, 62), { at: 1_000 });
    const queryable = await queryableRecording(
      [recordedVersion.link],
      [recordedVersion.link, unrecordedVersion.link],
      [...recordedVersion.blobs, ...unrecordedVersion.blobs],
    );
    expect(await recordedIdentityVersionsIn(queryable)).toEqual([
      {
        identifier: new LinkValue(recordedVersion.identity.identifier),
        signedIdentity: new LinkValue(recordedVersion.link),
      },
    ]);
  });

  it("hold none of what was written that is not a Signed Identity", async () => {
    const rootKey = keys.encode(signer(ed25519, 63).key);
    const queryable = await queryableRecording([rootKey.link], [rootKey.link], rootKey.blobs);
    expect(await recordedIdentityVersionsIn(queryable)).toEqual([]);
  });

  it("hold none of a Signed Identity written that another key signed", async () => {
    const { identity, blobs } = await publish(signer(ed25519, 64), { at: 1_000 });
    const forgedBytes = new Bytes(
      objectFormat.encode(
        new ObjectValue(signedIdentities.schema.link, {
          identity: new LinkValue(identity.link),
          signature: await signer(ed25519, 65).sign(digestOf(identity.link)),
        }),
      ),
    );
    const queryable = await queryableRecording([forgedBytes.link], [forgedBytes.link], [forgedBytes, ...blobs]);
    expect(await recordedIdentityVersionsIn(queryable)).toEqual([]);
  });
});
