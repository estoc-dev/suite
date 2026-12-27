import { ed25519, eip191, type SignedIdentity, SigningText } from "@estoc/identity";
import {
  BareLink,
  DecodedObject,
  type Link,
  ObjectValue,
  objectFormat,
  Reference,
  type TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { FunctionTable, type Queryable, QueryableSnapshot, type RowQuery } from "@estoc/query";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { recordedWrittenObjects, writtenObjectsOf } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { readRows } from "../../query/test/read-rows.ts";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import {
  type IdentityVersionData,
  identityVersionOf,
  type identityVersionSchema,
  identityVersions,
  identityVersionsOver,
} from "../src/identity-versions.ts";
import { type People, peopleFunctions } from "../src/index.ts";
import { key, keys, objectLinkingTo, peopleHavingSeen, publish, signedIdentities, signer } from "./fixtures.ts";

const writtenSigned = (data: ValueMap) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(signedIdentities.schema.link, data)));
const unsignedOf = (identity: Link<unknown>) =>
  writtenSigned({ identity: new BareLink(identity), signature: new Uint8Array() });

describe("the identity version of a signed identity", () => {
  const root = signer(ed25519);

  it.each([
    ["with no agents", () => publish(root, { at: 1_000 })],
    ["with agents", () => publish(root, { agents: [key(ed25519, 2)], at: 1_000 })],
  ])(
    "is the identifier and the at of an identity %s, with the links of it and of its signed identity",
    async (_, signIdentity) => {
      const signedIdentity = await signIdentity();
      expect(identityVersionOf(signedIdentity)).toEqual({
        identifier: Reference.fromBlob(signedIdentity.identity.root.object),
        at: 1_000,
        signedIdentity: Reference.fromBlob(signedIdentity.object),
        identity: Reference.fromBlob(signedIdentity.identity.object),
      });
    },
  );
});

async function readingOf(queryable: Queryable, rows: RowQuery<typeof identityVersionSchema>) {
  const snapshot = new QueryableSnapshot(queryable, await queryable.store.snapshot());
  const data: IdentityVersionData[] = [];
  for (const row of await readRows(snapshot, rows)) data.push(row.data);
  return data;
}

async function queryableHolding(roots: readonly TaggedObject[]): Promise<Queryable> {
  const queryable = new TableQueryable(
    newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(peopleFunctions),
  );
  await wrappedStoreOf(queryable.store).commit({ roots });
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
    expect(data).toEqual(
      expect.arrayContaining([identityVersionOf(first), identityVersionOf(second), identityVersionOf(ofAnother)]),
    );
  });

  it.each([
    ["with no agents", () => publish(root, { at: 1_000 })],
    ["with agents", () => publish(root, { agents: [key(ed25519, 2)], at: 1_000 })],
  ])("gives the row of an identity version %s", async (_, signIdentity) => {
    const signedIdentity = await signIdentity();
    const queryable = await queryableHolding([signedIdentity.object]);
    expect(await readingOf(queryable, identityVersions)).toEqual([identityVersionOf(signedIdentity)]);
  });

  it("gives no row of a Signed Identity that another key signed", async () => {
    const { identity } = await publish(root, { at: 1_000 });
    const forgedBlob = writtenSigned({
      identity: Reference.fromBlob(identity.object),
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
    const misfit = writtenSigned({ identity: Reference.fromBlob(identity.object) });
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
    await queryable.store.commit({ roots: writtenObjectsOf([recordedVersion.object], 1) });
    expect(await readingOf(queryable, recordedVersions)).toEqual([identityVersionOf(recordedVersion)]);
  });

  it("hold none of what the links give that is not a Signed Identity", async () => {
    const rootKey = keys.encode(signer(ed25519, 4).publicKey);
    const queryable = await queryableHolding([rootKey.object]);
    await queryable.store.commit({ roots: writtenObjectsOf([rootKey.object], 1) });
    expect(await readingOf(queryable, recordedVersions)).toEqual([]);
  });
});

describe("the identity versions a reader has seen", () => {
  const wallet = signer(eip191);
  const currentIn = async (people: People, { identity }: SignedIdentity) =>
    (await people.currentIdentityVersionOf(identity.identifier)).link;

  it("give as current the identity version of a root with the greatest at", async () => {
    const earlier = await publish(wallet, { agents: [key(ed25519, 3)], at: 1_000 });
    const later = await publish(wallet, { prior: earlier, agents: [key(ed25519, 2)], at: 2_000 });
    expect(await currentIn(await peopleHavingSeen(later, earlier), earlier)).toBe(later.link);
  });

  it("give as current of two identity versions at the same at that whose signed identity has the greater link", async () => {
    const first = await publish(wallet, { at: 500 });
    const [one, other] = await Promise.all([
      publish(wallet, { prior: first, agents: [key(ed25519, 2)], at: 1_000 }),
      publish(wallet, { prior: first, agents: [key(ed25519, 3)], at: 1_000 }),
    ]);
    const greater = one.link > other.link ? one : other;
    const lesser = greater === one ? other : one;
    expect(await currentIn(await peopleHavingSeen(lesser, greater), lesser)).toBe(greater.link);
  });

  it("give no current identity version of a root when none of them is of it", async () => {
    const signedIdentity = await publish(wallet, { agents: [key(ed25519, 2)], at: 1_000 });
    const other = await publish(signer(ed25519, 4), { agents: [key(ed25519, 2)], at: 2_000 });
    await expect(currentIn(await peopleHavingSeen(other), signedIdentity)).rejects.toThrow(
      `the reader holds no identity version of ${signedIdentity.identity.identifier}`,
    );
  });

  it("give as current the latest identity version, whether it lists agents or not", async () => {
    const published = await publish(wallet, { at: 1_000 });
    const delegated = await publish(wallet, { prior: published, agents: [key(ed25519, 2)], at: 2_000 });
    const republished = await publish(wallet, { prior: delegated, at: 3_000 });
    expect(await currentIn(await peopleHavingSeen(delegated), published)).toBe(delegated.link);
    expect(await currentIn(await peopleHavingSeen(published, republished), delegated)).toBe(republished.link);
  });

  it("give as current the latest identity version, whichever it follows", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const second = await publish(wallet, { prior: first, at: 2_000 });
    const branch = await publish(wallet, { prior: first, agents: [key(ed25519, 2)], at: 3_000 });
    const followingSecond = await publish(wallet, { prior: second, at: 4_000 });
    expect(await currentIn(await peopleHavingSeen(second, branch), first)).toBe(branch.link);
    expect(await currentIn(await peopleHavingSeen(followingSecond, branch), first)).toBe(followingSecond.link);
  });
});
