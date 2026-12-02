import { ed25519 } from "@estoc/identity";
import { digestOf, type Link, LinkValue, linkOf, ObjectValue, objectFormat } from "@estoc/object";
import { type Store, writtenObjectsOf } from "@estoc/store";
import { describe, expect, it } from "vitest";
import { recordedIdentityVersions } from "../src/index.ts";
import { dataOf, keys, memoryStore, publish, signedIdentities, signer } from "./fixtures.ts";

async function storeRecording(
  recordedLinks: readonly Link<unknown>[],
  roots: readonly Link<unknown>[],
  blobs: readonly Uint8Array[],
): Promise<Store> {
  const store = memoryStore();
  await store.commit({ roots, blobs: [...blobs, ...signedIdentities.schema.blobs] });
  await store.commit(writtenObjectsOf(recordedLinks, 1));
  return store;
}

const recordedIdentityVersionsIn = async (store: Store) =>
  dataOf(recordedIdentityVersions.boundTo(await store.snapshot()));

describe("the recorded identity versions", () => {
  it("hold the identifier and the link of a Signed Identity that a Written Object among the records links to, and none of one that is held and not recorded", async () => {
    const recordedVersion = await publish(signer(ed25519, 61), { at: 1_000 });
    const unrecordedVersion = await publish(signer(ed25519, 62), { at: 1_000 });
    const store = await storeRecording(
      [recordedVersion.link],
      [recordedVersion.link, unrecordedVersion.link],
      [...recordedVersion.blobs, ...unrecordedVersion.blobs],
    );
    expect(await recordedIdentityVersionsIn(store)).toEqual([
      {
        identifier: new LinkValue(recordedVersion.identity.identifier),
        signedIdentity: new LinkValue(recordedVersion.link),
      },
    ]);
  });

  it("hold none of what was written that is not a Signed Identity", async () => {
    const rootKey = keys.encode(signer(ed25519, 63).key);
    const store = await storeRecording([rootKey.link], [rootKey.link], rootKey.blobs);
    expect(await recordedIdentityVersionsIn(store)).toEqual([]);
  });

  it("hold none of a Signed Identity written that another key signed", async () => {
    const { identity, blobs } = await publish(signer(ed25519, 64), { at: 1_000 });
    const forgedBytes = objectFormat.encode(
      new ObjectValue(signedIdentities.schema.link, {
        identity: new LinkValue(identity.link),
        signature: await signer(ed25519, 65).sign(digestOf(identity.link)),
      }),
    );
    const store = await storeRecording([linkOf(forgedBytes)], [linkOf(forgedBytes)], [forgedBytes, ...blobs]);
    expect(await recordedIdentityVersionsIn(store)).toEqual([]);
  });
});
