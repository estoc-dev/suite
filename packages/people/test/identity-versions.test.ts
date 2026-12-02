import { ed25519, eip191, loadIdentity, type SignedIdentityObject, type Signer, SoftwareSigner } from "@estoc/identity";
import { digestOf, type Link, LinkValue, linkOf, ObjectValue, objectFormat, type ValueMap } from "@estoc/object";
import {
  FunctionTable,
  failureSchema,
  recordedWrittenObjects,
  SqliteBackend,
  Store,
  type UniformCollection,
  writtenObjectsOf,
} from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { describe, expect, it } from "vitest";
import {
  type IdentityVersionData,
  identityVersionOf,
  identityVersions,
  identityVersionsOver,
} from "../src/identity-versions.ts";
import { type People, peopleFunctions } from "../src/index.ts";
import {
  countingVersionsIn,
  key,
  keys,
  peopleHavingSeen,
  publish,
  signedIdentities,
  signer,
  sortedLinksOf,
  storeHavingSeen,
} from "./fixtures.ts";

const writtenSigned = (data: ValueMap) => objectFormat.encode(new ObjectValue(signedIdentities.schema.link, data));
const unsignedOf = (identity: Link<unknown>) =>
  writtenSigned({ identity: new LinkValue(identity), signature: new Uint8Array() });

describe("the identity version of a signed identity", () => {
  const root = signer(ed25519);

  it.each([
    ["with no agents", () => publish(root, { at: 1_000 })],
    ["with agents", () => publish(root, { agents: [key(ed25519, 2)], at: 1_000 })],
  ])("is the identifier, the at and the link of an identity %s", async (_, signIdentity) => {
    const signedIdentity = await signIdentity();
    expect(identityVersionOf(signedIdentity)).toEqual({
      identifier: new LinkValue(signedIdentity.identity.identifier),
      at: 1_000,
      signedIdentity: new LinkValue(signedIdentity.link),
    });
  });

  it("names itself as its last crisis when it is a crisis", async () => {
    const crisis = await publish(root, { prior: await publish(root, { at: 1_000 }), isCrisis: true, at: 2_000 });
    expect(identityVersionOf(crisis)).toEqual({
      identifier: new LinkValue(crisis.identity.identifier),
      at: 2_000,
      signedIdentity: new LinkValue(crisis.link),
      lastCrisis: new LinkValue(crisis.link),
    });
  });

  it("names as its last crisis the latest crisis it follows", async () => {
    const first = await publish(root, { isCrisis: true, at: 1_000 });
    const crisis = await publish(root, { prior: first, isCrisis: true, at: 2_000 });
    const after = await publish(root, { prior: await publish(root, { prior: crisis, at: 3_000 }), at: 4_000 });
    expect(identityVersionOf(after)).toEqual({
      identifier: new LinkValue(after.identity.identifier),
      at: 4_000,
      signedIdentity: new LinkValue(after.link),
      lastCrisis: new LinkValue(crisis.link),
    });
  });
});

async function readingOf(store: Store, collection: UniformCollection<IdentityVersionData>) {
  const rows = collection.boundTo(await store.snapshot());
  const data: IdentityVersionData[] = [];
  for await (const row of rows) data.push(row.data);
  const failedInputs: Link<unknown>[] = [];
  for await (const failure of rows.results.rowsOf(failureSchema)) failedInputs.push(failure.data.input.link);
  return { data, failedInputs };
}

async function storeHolding(roots: readonly Link<unknown>[], blobs: readonly Uint8Array[]): Promise<Store> {
  const store = new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(peopleFunctions));
  await store.commit({ roots, blobs: [...blobs, ...signedIdentities.schema.blobs] });
  return store;
}

describe("the index of identity versions", () => {
  // why: the kit that the index reads by keeps what it has signed or verified, so what the index is
  // to verify is published by another kit, as a root that signs nothing else.
  const elsewhere = loadIdentity([ed25519]);
  const freshRoot = () => SoftwareSigner.fromSecretKey(ed25519, crypto.getRandomValues(new Uint8Array(32)));
  const root = signer(ed25519, 4);

  it("gives the row of each identity version the store holds", async () => {
    const first = await publish(signer(ed25519, 5), { at: 2_000 });
    const second = await publish(signer(ed25519, 5), { prior: first, at: 3_000 });
    const ofAnother = await publish(signer(ed25519, 6), { at: 1_000 });
    const store = await storeHolding([ofAnother.link, second.link], [...ofAnother.blobs, ...second.blobs]);

    const { data, failedInputs } = await readingOf(store, identityVersions);
    expect(data).toHaveLength(3);
    expect(data).toEqual(
      expect.arrayContaining([identityVersionOf(first), identityVersionOf(second), identityVersionOf(ofAnother)]),
    );
    expect(failedInputs).toEqual([]);
  });

  it.each([
    ["with no agents", (root: Signer) => elsewhere.publish(root, { at: 1_000 })],
    ["with agents", (root: Signer) => elsewhere.publish(root, { agents: [key(ed25519, 2)], at: 1_000 })],
  ])("gives the row of an identity version %s that it has not read before", async (_, signIdentity) => {
    const signedIdentity = await signIdentity(freshRoot());
    const store = await storeHolding([signedIdentity.link], signedIdentity.blobs);
    expect(await readingOf(store, identityVersions)).toEqual({
      data: [identityVersionOf(signedIdentity)],
      failedInputs: [],
    });
  });

  it("fails on a Signed Identity that another key signed", async () => {
    const { identity, blobs } = await publish(root, { at: 1_000 });
    const forgedBytes = writtenSigned({
      identity: new LinkValue(identity.link),
      signature: await signer(ed25519, 9).sign(digestOf(identity.link)),
    });
    const store = await storeHolding([linkOf(forgedBytes)], [forgedBytes, ...blobs]);
    expect(await readingOf(store, identityVersions)).toEqual({ data: [], failedInputs: [linkOf(forgedBytes)] });
  });

  it("fails on a Signed Identity that names what is not an identity", async () => {
    const rootKey = keys.encode(root.key);
    const signedIdentityBytes = unsignedOf(rootKey.link);
    const store = await storeHolding([linkOf(signedIdentityBytes)], [signedIdentityBytes, ...rootKey.blobs]);
    expect(await readingOf(store, identityVersions)).toEqual({ data: [], failedInputs: [linkOf(signedIdentityBytes)] });
  });

  it("gives no row of an object that names the schema of a Signed Identity and does not fit it, and that is no failure", async () => {
    const { identity, blobs } = await publish(root, { at: 1_000 });
    const misfit = writtenSigned({ identity: new LinkValue(identity.link) });
    const store = await storeHolding([linkOf(misfit)], [misfit, ...blobs]);
    expect(await readingOf(store, identityVersions)).toEqual({ data: [], failedInputs: [] });
  });

  it("gives no row of an object of another schema, and that is no failure", async () => {
    const rootKey = keys.encode(root.key);
    const store = await storeHolding([rootKey.link], rootKey.blobs);
    expect(await readingOf(store, identityVersions)).toEqual({ data: [], failedInputs: [] });
  });
});

describe("the identity versions over a collection", () => {
  const recordedVersions = identityVersionsOver(recordedWrittenObjects.linksAt("object"));

  it("hold the row of a Signed Identity given, and none of one that is held and not given", async () => {
    const recordedVersion = await publish(signer(ed25519, 7), { at: 1_000 });
    const unrecordedVersion = await publish(signer(ed25519, 8), { at: 1_000 });
    const store = await storeHolding(
      [recordedVersion.link, unrecordedVersion.link],
      [...recordedVersion.blobs, ...unrecordedVersion.blobs],
    );
    await store.commit(writtenObjectsOf([recordedVersion.link], 1));
    expect(await readingOf(store, recordedVersions)).toEqual({
      data: [identityVersionOf(recordedVersion)],
      failedInputs: [],
    });
  });

  it("hold none of what the collection gives that is not a Signed Identity, and that is no failure", async () => {
    const rootKey = keys.encode(signer(ed25519, 4).key);
    const store = await storeHolding([rootKey.link], rootKey.blobs);
    await store.commit(writtenObjectsOf([rootKey.link], 1));
    expect(await readingOf(store, recordedVersions)).toEqual({ data: [], failedInputs: [] });
  });
});

describe("the identity versions a reader has seen", () => {
  const wallet = signer(eip191);
  const currentIn = async (people: People, { identity }: SignedIdentityObject) =>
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

  it("give as current the latest that follows the latest crisis, not a later one on a branch the crisis cuts", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const crisis = await publish(wallet, { prior: first, isCrisis: true, at: 2_000 });
    const branch = await publish(wallet, { prior: first, agents: [key(ed25519, 2)], at: 3_000 });
    expect(await currentIn(await peopleHavingSeen(crisis, branch), first)).toBe(crisis.link);
  });

  it("give as current a later crisis on another branch over the identity versions that follow an earlier one", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const crisis = await publish(wallet, { prior: first, isCrisis: true, at: 2_000 });
    const after = await publish(wallet, { prior: crisis, at: 4_000 });
    const later = await publish(wallet, { prior: first, isCrisis: true, at: 3_000 });
    expect(await currentIn(await peopleHavingSeen(after, later), first)).toBe(later.link);
  });
});

describe("the counting identity versions of a root", () => {
  const wallet = signer(eip191);

  it("are the identity versions of that root the store holds, each once, the latest of them current", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [key(ed25519, 2)], at: 2_000 });
    const third = await publish(wallet, { prior: second, agents: [key(ed25519, 3)], at: 3_000 });
    const branch = await publish(wallet, { prior: first, agents: [key(ed25519, 4)], at: 2_500 });
    const other = await publish(signer(ed25519, 9), { agents: [key(ed25519, 2)], at: 1_500 });
    expect(await countingVersionsIn(await storeHavingSeen(branch, third, other), first)).toEqual({
      counting: sortedLinksOf([first, second, branch, third]),
      current: [third.link],
    });
  });

  it("are the latest crisis and those that follow it, once the store holds one that follows it", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const second = await publish(wallet, { prior: first, agents: [key(ed25519, 2)], at: 2_000 });
    const crisis = await publish(wallet, { prior: second, isCrisis: true, at: 3_000 });
    const after = await publish(wallet, { prior: crisis, agents: [key(ed25519, 3)], at: 4_000 });
    expect(await countingVersionsIn(await storeHavingSeen(after), second)).toEqual({
      counting: sortedLinksOf([crisis, after]),
      current: [after.link],
    });
  });

  it("are the latest crisis alone, against a later identity version on a branch it cuts", async () => {
    const first = await publish(wallet, { at: 1_000 });
    const crisis = await publish(wallet, { prior: first, isCrisis: true, at: 2_000 });
    const branch = await publish(wallet, { prior: first, agents: [key(ed25519, 2)], at: 3_000 });
    expect(await countingVersionsIn(await storeHavingSeen(crisis, branch), branch)).toEqual({
      counting: [crisis.link],
      current: [crisis.link],
    });
  });

  it("are none where the store holds no identity version of that root", async () => {
    const published = await publish(wallet, { at: 1_000 });
    const other = await publish(signer(ed25519, 9), { at: 2_000 });
    expect(await countingVersionsIn(await storeHavingSeen(other), published)).toEqual({ counting: [], current: [] });
  });
});
