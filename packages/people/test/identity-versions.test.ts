import { ed25519, type SignedIdentity, SigningText } from "@estoc/identity";
import {
  DecodedObject,
  encodeObject,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
  type TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { FunctionTable, type Queryable, QueryableSnapshot, type RowQuery } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { recordedWrittenObjects, writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import {
  type IdentityVersionData,
  identityVersionOf,
  identityVersionSchema,
  identityVersions,
  identityVersionsOver,
} from "../src/identity-versions.ts";
import { peopleFunctions } from "../src/index.ts";
import { keys, objectLinkingTo, publish, signedIdentities, signer } from "./fixtures.ts";

const writtenSigned = (data: ValueMap) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(signedIdentities.schema.link, data)));
const unsignedOf = (identity: Link<unknown>) =>
  writtenSigned({ identity: new LinkValue(identity), signature: new Uint8Array() });
const rowOf = (signedIdentity: SignedIdentity): IdentityVersionData =>
  encodeObject(identityVersionSchema, identityVersionOf(signedIdentity)).data;

describe("the identity version of a signed identity", () => {
  const root = signer(ed25519);

  it("is the root and the at of its identity, with the objects of it and of its signed identity", async () => {
    const signedIdentity = await publish(root, { at: 1_000 });
    expect(identityVersionOf(signedIdentity)).toEqual({
      identifier: signedIdentity.identity.root.object,
      at: 1_000,
      signedIdentity: signedIdentity.object,
      identity: signedIdentity.identity.object,
    });
  });
});

async function readingOf(queryable: Queryable, rows: RowQuery<typeof identityVersionSchema>) {
  const snapshot = new QueryableSnapshot(queryable, await queryable.store.readHead());
  const data: IdentityVersionData[] = [];
  for (const row of await readRows(snapshot, rows)) data.push(row.data);
  return data;
}

async function queryableHolding(roots: readonly TaggedObject[]): Promise<Queryable> {
  const queryable = new TableQueryable(
    new Store(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(peopleFunctions),
  );
  await queryable.store.commit({ roots, at: 0 });
  return queryable;
}

describe("the index of identity versions", () => {
  const root = signer(ed25519, 4);

  it("gives the row of each identity version the store holds", async () => {
    const first = await publish(signer(ed25519, 5), { at: 2_000 });
    const second = await publish(signer(ed25519, 5), { prior: first, at: 3_000 });
    const ofAnother = await publish(signer(ed25519, 6), { at: 1_000 });
    const queryable = await queryableHolding([ofAnother.object, second.object]);

    const data = await readingOf(queryable, identityVersions);
    expect(data).toHaveLength(3);
    expect(data).toEqual(expect.arrayContaining([rowOf(first), rowOf(second), rowOf(ofAnother)]));
  });

  it("gives no row of a Signed Identity that another key signed", async () => {
    const { identity } = await publish(root, { at: 1_000 });
    const forgedBlob = writtenSigned({
      identity: new LinkValue(identity.link),
      signature: await signer(ed25519, 9).sign(SigningText.fromIdentity(identity.link)),
    });
    const queryable = await queryableHolding([
      await objectLinkingTo(forgedBlob, signedIdentities.schema, identity.object),
    ]);
    expect(await readingOf(queryable, identityVersions)).toEqual([]);
  });

  it("gives no row of a Signed Identity that names what is not an identity", async () => {
    const rootKey = keys.encode(root.publicKey);
    const signedIdentityBlob = unsignedOf(rootKey.link);
    const queryable = await queryableHolding([
      await objectLinkingTo(signedIdentityBlob, signedIdentities.schema, rootKey.object),
    ]);
    expect(await readingOf(queryable, identityVersions)).toEqual([]);
  });

  it("gives no row of an object that names the schema of a Signed Identity and does not fit it", async () => {
    const { identity } = await publish(root, { at: 1_000 });
    const misfit = writtenSigned({ identity: new LinkValue(identity.link) });
    const queryable = await queryableHolding([await objectLinkingTo(misfit, signedIdentities.schema, identity.object)]);
    expect(await readingOf(queryable, identityVersions)).toEqual([]);
  });

  it("gives no row of an object of another schema", async () => {
    const rootKey = keys.encode(root.publicKey);
    const queryable = await queryableHolding([rootKey.object]);
    expect(await readingOf(queryable, identityVersions)).toEqual([]);
  });
});

describe("the identity versions over links", () => {
  const recordedVersions = identityVersionsOver(recordedWrittenObjects.blobsLinkedAt("object"));

  it("hold the row of a Signed Identity given, and none of one that is held and not given", async () => {
    const recordedVersion = await publish(signer(ed25519, 7), { at: 1_000 });
    const unrecordedVersion = await publish(signer(ed25519, 8), { at: 1_000 });
    const queryable = await queryableHolding([recordedVersion.object, unrecordedVersion.object]);
    await queryable.store.commit({ roots: writtenObjectsOf([recordedVersion.object], 1), at: 0 });
    expect(await readingOf(queryable, recordedVersions)).toEqual([rowOf(recordedVersion)]);
  });

  it("hold none of what the links give that is not a Signed Identity", async () => {
    const rootKey = keys.encode(signer(ed25519, 4).publicKey);
    const queryable = await queryableHolding([rootKey.object]);
    await queryable.store.commit({ roots: writtenObjectsOf([rootKey.object], 1), at: 0 });
    expect(await readingOf(queryable, recordedVersions)).toEqual([]);
  });
});
