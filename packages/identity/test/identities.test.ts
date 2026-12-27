import {
  AbsentBlob,
  BareLink,
  type Blob,
  DataObject,
  DecodedObject,
  decodeBlob,
  ExtendedScope,
  emptyScope,
  encodeObject,
  type Link,
  ObjectValue,
  objectFormat,
  Reference,
  Scope,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { array, bytes, link, optional, schema, unixMilliseconds } from "@estoc/schema";
import { bytesToHex } from "@noble/hashes/utils.js";
import { assert, describe, expect, expectTypeOf, it, vi } from "vitest";
import { Identity } from "../src/identity.ts";
import {
  type CurveScheme,
  ed25519,
  eip191,
  identityKit,
  identitySchema,
  isSameKey,
  type PublicKey,
  type SignedIdentityData,
  SigningText,
  SoftwareSigner,
  signedIdentitySchema,
  solanaOffchain,
} from "../src/index.ts";
import { SignedIdentity } from "../src/signed-identity.ts";
import { objectReading, publish, readClosureBlobs, readFromClosureOf, schemes, sortedLinksOf } from "./fixtures.ts";

const { keys, identities, signedIdentities } = identityKit;

const signer = (scheme: CurveScheme, fill = 1) => SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));
const key = (scheme: CurveScheme, fill = 1) => signer(scheme, fill).publicKey;
const encodeIdentityBlob = (data: ValueMap) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(identities.schema.link, data)));
const encodeSignedIdentityBlob = (data: ValueMap) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(signedIdentities.schema.link, data)));
// why: a signed identity's identity is read before its root's signature is verified, so one that
// names an identity that does not read is refused for the identity, whatever its signature.
const wrapWithEmptySignature = (identity: Link<unknown>) =>
  encodeSignedIdentityBlob({ identity: new BareLink(identity), signature: new Uint8Array() });
const readFrom = async (blob: Blob, ...blobs: Blob[]) =>
  signedIdentities.read(objectReading(wrapWithEmptySignature(blob.link), blob, ...blobs));
const signedFrom = async (root: SoftwareSigner, data: ValueMap) => {
  const blob = encodeIdentityBlob(data);
  const signedIdentityBlob = encodeSignedIdentityBlob({
    identity: new BareLink(blob.link),
    signature: await root.sign(SigningText.fromIdentity(blob.link)),
  });
  return { link: signedIdentityBlob.link, blobs: [signedIdentityBlob, blob] as const };
};

describe("an identity", () => {
  it("names its root by the link of the root's object, and holds its agents and its at", () => {
    const identity = identities.encode(key(ed25519), { at: 1_000 });
    expect(identity.object.data).toEqual({
      root: Reference.fromBlob(keys.encode(key(ed25519)).object),
      agents: [],
      at: 1_000,
    });
    expect(identity.at).toBe(1_000);
  });

  it("has the link of its root as its identifier", () => {
    const identity = identities.encode(key(ed25519), { at: 1_000 });
    expect(identity.identifier).toBe(identity.root.link);
  });

  it("is another identity for the same bytes in another scheme", () => {
    const { bytes } = key(ed25519);
    const plain = identities.encode({ scheme: ed25519, bytes }, { at: 0 });
    const solana = identities.encode({ scheme: solanaOffchain, bytes }, { at: 0 });
    expect(plain.object.type).toBe(solana.object.type);
    expect(plain.link).not.toBe(solana.link);
  });

  it("has its root and its agents sign for it, and no other key, as it is read", async () => {
    const signedIdentity = await publish(signer(ed25519), { agents: [key(ed25519, 2)], at: 0 });
    const { identity } = await signedIdentities.read(await readFromClosureOf(signedIdentity.object));
    expect(identity.hasSigner(identity.root)).toBe(true);
    expect(identity.hasSigner(keys.encode(key(ed25519, 2)))).toBe(true);
    expect(identity.hasSigner(keys.encode(key(ed25519, 3)))).toBe(false);
  });

  it("reads as its closure its object, its root's, and the closures of their schemas", async () => {
    const identity = identities.encode(key(eip191), { at: 0 });
    expect(sortedLinksOf(await readClosureBlobs(identity.object))).toEqual(
      [identity.link, identitySchema.link, schemaRoot.link, identity.root.link, identity.root.object.type].sort(),
    );
  });

  it("is refused without the blob of its root", async () => {
    await expect(readFrom(identities.encode(key(ed25519), { at: 0 }).object)).rejects.toThrow(/no blob is given/);
  });

  it("is refused when its root is not a key", async () => {
    const other = identities.encode(key(ed25519), { at: 0 });
    await expect(
      readFrom(encodeIdentityBlob({ root: Reference.fromBlob(other.object), agents: [], at: 0 }), other.object),
    ).rejects.toThrow(`${identitySchema.link} is not a schema read here`);
  });

  it.each<[string, (root: Reference<unknown>) => ValueMap]>([
    ["a field besides prior, root, agents and at", (root) => ({ root, agents: [], at: 0, name: "alice" })],
    ["its root as a bare string", (root) => ({ root: root.link, agents: [], at: 0 })],
    ["no root", () => ({ agents: [], at: 0 })],
    ["no agents", (root) => ({ root, at: 0 })],
    ["no at", (root) => ({ root, agents: [] })],
    ["an at that is a string", (root) => ({ root, agents: [], at: "0" })],
    ["a crisis", (root) => ({ root, agents: [], crisis: true, at: 0 })],
    ["its prior as a bare string", (root) => ({ prior: root.link, root, agents: [], at: 0 })],
  ])("is refused with %s", async (_, data) => {
    const root = keys.encode(key(ed25519));
    await expect(
      readFrom(encodeIdentityBlob(data(Reference.fromBlob(root.object))), ...(await readClosureBlobs(root.object))),
    ).rejects.toThrow(/does not fit/);
  });

  it("is refused when its object does not link to the root it is given", () => {
    const object = encodeObject(identitySchema, {
      root: Reference.fromBlob(keys.encode(key(ed25519)).object),
      agents: [],
      at: 0,
    });
    expect(() => new Identity(object, undefined, keys.encode(key(ed25519, 2)), [])).toThrow(
      /does not link to .* as its root/,
    );
  });

  it("is refused when it is written to another schema", async () => {
    const other = keys.encode(key(ed25519));
    await expect(readFrom(other.object)).rejects.toThrow(`the object is written to ${other.object.type}`);
  });

  it("is not read of an object written to another schema of the same fields, which the compiler checks", () => {
    const draftSchema = schema("Draft", {
      prior: optional(link()),
      root: link(),
      agents: array(link()),
      at: unixMilliseconds(),
    });
    expectTypeOf<DataObject<typeof draftSchema>>().not.toExtend<Parameters<typeof identities.read>[0]>();
  });

  it("is refused when the scope gives another blob for its link", async () => {
    const identity = identities.encode(key(ed25519), { at: 0 });
    const other = identities.encode(key(ed25519, 2), { at: 0 });
    const signedIdentityBlob = wrapWithEmptySignature(identity.link);
    const scope = new Scope(async (link) => (link === identity.link ? other.object : undefined));
    await expect(signedIdentities.read(new TaggedObject(signedIdentityBlob, scope))).rejects.toThrow(/another blob/);
  });
});

describe("a signed identity", () => {
  const readSignedFrom = async (blob: DecodedObject, ...blobs: readonly Blob[]) =>
    signedIdentities.read(objectReading(blob, ...blobs));
  const signedBy = async (by: SoftwareSigner, identity = identities.encode(by.publicKey, { at: 0 })) => ({
    identity: Reference.fromBlob(identity.object),
    signature: await by.sign(SigningText.fromIdentity(identity.link)),
  });

  it("is not verified of an object written to another schema of the same fields, which the compiler checks", () => {
    const otherSchema = schema("Another", { identity: link(), signature: bytes() });
    expectTypeOf<DataObject<typeof otherSchema>>().not.toExtend<Parameters<typeof signedIdentities.verify>[0]>();
  });

  it("verified of an object that came with blobs that read nothing themselves reads its closure of that object", async () => {
    const signedIdentity = await publish(signer(ed25519), {
      prior: await publish(signer(ed25519), { at: 500 }),
      at: 1_000,
    });
    const blobs = (await readClosureBlobs(signedIdentity.object)).map(({ bytes }) => decodeBlob(bytes));
    const object = new DataObject(
      new TaggedObject(signedIdentity.object, new ExtendedScope(emptyScope, blobs)),
      signedIdentitySchema,
    );
    const verified = await signedIdentities.verify(object);
    expect((await verified.object.readLinkedBlob(verified.identity.link)).bytes).toEqual(
      verified.identity.object.bytes,
    );
    expect(sortedLinksOf(await readClosureBlobs(verified.object))).toEqual(sortedLinksOf(blobs));
  });

  it.each(schemes)("signed by a $name root reads back from its closure with its identity", async (scheme) => {
    const signedIdentity = await publish(signer(scheme), { at: 1_000 });
    const read = await signedIdentities.read(await readFromClosureOf(signedIdentity.object));
    expect(read.link).toBe(signedIdentity.link);
    expect(read.identity).toEqual(identities.encode(key(scheme), { at: 1_000 }));
    expect(isSameKey(read.identity.root, key(scheme))).toBe(true);
    expect(read.signature).toEqual(signedIdentity.signature);
  });

  it("reads as its closure its object, its schema, and the closure of its identity", async () => {
    const signedIdentity = await publish(signer(ed25519), { at: 0 });
    const identityLinks = sortedLinksOf(await readClosureBlobs(signedIdentity.identity.object));
    expect(sortedLinksOf(await readClosureBlobs(signedIdentity.object))).toEqual(
      [signedIdentity.link, signedIdentitySchema.link, ...identityLinks].sort(),
    );
  });

  it("holds the identity its root is given to sign", async () => {
    const identity = identities.encode(key(ed25519), { agents: [key(ed25519, 2)], at: 1_000 });
    const signedIdentity = await signedIdentities.sign(identity, signer(ed25519));
    expect(signedIdentity.identity).toBe(identity);
  });

  it.each<[string, SoftwareSigner]>([
    ["an agent of the identity", signer(ed25519, 2)],
    ["the bytes of the root in another scheme", signer(solanaOffchain)],
  ])("is not asked of a signer whose key is %s", async (_, by) => {
    const identity = identities.encode(key(ed25519), { agents: [key(ed25519, 2)], at: 0 });
    const sign = vi.fn((text: SigningText) => by.sign(text));
    await expect(signedIdentities.sign(identity, { publicKey: by.publicKey, sign })).rejects.toThrow(
      `the signer's key is not the root of ${identity.link}`,
    );
    expect(sign).not.toHaveBeenCalled();
  });

  it("is refused when another key signed it", async () => {
    const identity = identities.encode(key(ed25519), { at: 0 });
    const blob = encodeSignedIdentityBlob(await signedBy(signer(ed25519, 2), identity));
    await expect(readSignedFrom(blob, ...(await readClosureBlobs(identity.object)))).rejects.toThrow(/did not sign/);
  });

  it("is refused when it names another identity than its root signed", async () => {
    const other = identities.encode(key(ed25519, 2), { at: 0 });
    const data = { ...(await signedBy(signer(ed25519))), identity: Reference.fromBlob(other.object) };
    await expect(
      readSignedFrom(encodeSignedIdentityBlob(data), ...(await readClosureBlobs(other.object))),
    ).rejects.toThrow(/did not sign/);
  });

  it("is refused when its object does not link to the identity it is given", async () => {
    const by = signer(ed25519);
    const identity = identities.encode(by.publicKey, { at: 0 });
    const other = identities.encode(by.publicKey, { at: 1 });
    const object = encodeObject(signedIdentitySchema, {
      ...(await signedBy(by, identity)),
      identity: Reference.fromBlob(other.object),
    });
    expect(() => new SignedIdentity(object, identity)).toThrow(/does not link to/);
  });

  it("is refused without the blobs of its identity", async () => {
    await expect(readSignedFrom(encodeSignedIdentityBlob(await signedBy(signer(ed25519))))).rejects.toThrow(
      /no blob is given/,
    );
  });

  it.each<[string, (fields: SignedIdentityData) => ValueMap]>([
    ["a field besides identity and signature", (fields) => ({ ...fields, at: 0 })],
    ["its signature in hex, which is a string", (fields) => ({ ...fields, signature: bytesToHex(fields.signature) })],
    ["no signature", ({ signature: _, ...fields }) => fields],
  ])("is refused with %s", async (_, change) => {
    const identity = identities.encode(key(ed25519), { at: 0 });
    const blob = encodeSignedIdentityBlob(change(await signedBy(signer(ed25519))));
    await expect(readSignedFrom(blob, ...(await readClosureBlobs(identity.object)))).rejects.toThrow(/does not fit/);
  });
});

describe("the agents of an identity", () => {
  it("read back from its closure in the order its root lists them", async () => {
    const agents = [key(ed25519, 3), key(solanaOffchain, 2), key(eip191, 4)];
    const signedIdentity = await publish(signer(eip191), { agents, at: 0 });
    const read = await signedIdentities.read(await readFromClosureOf(signedIdentity.object));
    expect(read.identity).toEqual(signedIdentity.identity);
    expect(isSameKey(read.identity.root, key(eip191))).toBe(true);
    expect(read.identity.agents.map(({ link }) => link)).toEqual(agents.map((agent) => keys.encode(agent).link));
  });

  it("are named by the links of their objects", async () => {
    const { identity } = await publish(signer(ed25519), { agents: [key(ed25519, 2)], at: 1_000 });
    expect(identity.object.data).toEqual({
      root: Reference.fromBlob(keys.encode(key(ed25519)).object),
      agents: [Reference.fromBlob(keys.encode(key(ed25519, 2)).object)],
      at: 1_000,
    });
  });

  it("make another identity of the same root, and of the same someone", async () => {
    const { identity } = await publish(signer(ed25519), { agents: [key(ed25519, 2)], at: 0 });
    const own = identities.encode(key(ed25519), { at: 0 });
    expect(identity.link).not.toBe(own.link);
    expect(identity.root.link).toBe(own.root.link);
    expect(identity.identifier).toBe(own.identifier);
  });

  it("are read in the closure of the identity with the root and the closures of their schemas", async () => {
    const { identity } = await publish(signer(eip191), { agents: [key(ed25519, 2), key(ed25519, 3)], at: 0 });
    const [first, second] = identity.agents;
    assert.exists(first);
    assert.exists(second);
    expect(sortedLinksOf(await readClosureBlobs(identity.object))).toEqual(
      [
        identity.link,
        identitySchema.link,
        schemaRoot.link,
        identity.root.link,
        identity.root.object.type,
        first.link,
        first.object.type,
        second.link,
      ].sort(),
    );
  });

  it("are refused when one is not a key", async () => {
    const root = keys.encode(key(ed25519));
    const other = identities.encode(key(ed25519, 2), { at: 0 });
    const blob = encodeIdentityBlob({
      root: Reference.fromBlob(root.object),
      agents: [Reference.fromBlob(other.object)],
      at: 0,
    });
    await expect(readFrom(blob, ...(await readClosureBlobs(root.object)), other.object)).rejects.toThrow(
      `${identitySchema.link} is not a schema read here`,
    );
  });

  it.each<[string, number[]]>([
    ["another agent", [2, 4]],
    ["one agent fewer", [2]],
    ["the same agents in another order", [3, 2]],
  ])("are refused when the identity is given %s than its object links to", (_, fills) => {
    const root = keys.encode(key(ed25519));
    const object = encodeObject(identitySchema, {
      root: Reference.fromBlob(root.object),
      agents: [2, 3].map((fill) => Reference.fromBlob(keys.encode(key(ed25519, fill)).object)),
      at: 0,
    });
    const agents = fills.map((fill) => keys.encode(key(ed25519, fill)));
    expect(() => new Identity(object, undefined, root, agents)).toThrow(/links to other agents than it is given/);
  });

  it("are read with none of them left unfinished once the reading of one has failed", async () => {
    const signedIdentity = await publish(signer(ed25519), { agents: [key(ed25519, 2), key(ed25519, 3)], at: 0 });
    const closure = new ExtendedScope(emptyScope, await readClosureBlobs(signedIdentity.object));
    const agentLinks = new Set<Link<unknown>>(signedIdentity.identity.agents.map(({ link }) => link));
    let hasFailed = false;
    let unfinishedReadCount = 0;
    const scope = new Scope(async (link) => {
      if (!agentLinks.has(link)) return closure.get(link);
      if (!hasFailed) {
        hasFailed = true;
        throw new Error("the store failed to read");
      }
      unfinishedReadCount += 1;
      return new Promise<never>(() => {});
    });
    const object = new TaggedObject(new DecodedObject(signedIdentity.object.bytes), scope);
    await expect(signedIdentities.read(object)).rejects.toThrow("the store failed to read");
    expect(unfinishedReadCount).toBe(0);
  });

  it("can be none", async () => {
    const signedIdentity = await publish(signer(ed25519), { agents: [], at: 0 });
    const read = await signedIdentities.read(await readFromClosureOf(signedIdentity.object));
    expect(read.identity.agents).toEqual([]);
  });
});

describe("an identity that follows another", () => {
  const root = signer(eip191);

  it("names the signed identity it follows, and reads back from its closure with it", async () => {
    const first = await publish(root, { at: 1_000 });
    const second = await publish(root, { prior: first, agents: [key(ed25519, 2)], at: 2_000 });
    expect(second.identity.object.data.prior).toEqual(Reference.fromBlob(first.object));
    const read = await signedIdentities.read(await readFromClosureOf(second.object));
    expect(read.identity.prior?.link).toBe(first.link);
    expect(read.identity.prior?.identity).toEqual(first.identity);
  });

  it("is verified with the versions it follows read of the scope its object is given with", async () => {
    const first = await publish(root, { at: 1_000 });
    const second = await publish(root, { prior: first, agents: [key(ed25519, 2)], at: 2_000 });
    const scope = new ExtendedScope(emptyScope, await readClosureBlobs(second.object));
    const read = await signedIdentities.read(new TaggedObject(new DecodedObject(second.object.bytes), scope));
    expect(read.identity.prior?.identity).toEqual(first.identity);
    expect(read.identity.agents.map(({ link }) => link)).toEqual(second.identity.agents.map(({ link }) => link));
  });

  it("reads in its closure the closure of every identity version it follows", async () => {
    const first = await publish(root, { agents: [key(ed25519, 2)], at: 1_000 });
    const second = await publish(root, { prior: first, agents: [key(ed25519, 3)], at: 2_000 });
    const third = await publish(root, { prior: second, at: 3_000 });
    expect(sortedLinksOf(await readClosureBlobs(third.identity.object))).toEqual(
      expect.arrayContaining([second.link, ...sortedLinksOf(await readClosureBlobs(first.object))]),
    );
  });

  it.each<[string, PublicKey, number, RegExp]>([
    ["an identity version of another root", key(ed25519, 2), 2_000, /has another root/],
    ["an identity version at the same at", key(eip191), 1_000, /is not later/],
  ])("is refused as it is encoded when it follows %s", async (_, rootKey, at, error) => {
    const prior = await publish(root, { at: 1_000 });
    expect(() => identities.encode(rootKey, { prior, at })).toThrow(error);
  });

  it.each<[string, SoftwareSigner, number, RegExp]>([
    ["an identity version of another root", signer(ed25519, 2), 2_000, /has another root/],
    ["a later identity version", root, 500, /is not later/],
  ])("is refused as it is read when it follows %s", async (_, by, at, error) => {
    const prior = await publish(root, { at: 1_000 });
    const rootKey = keys.encode(by.publicKey);
    const signedIdentity = await signedFrom(by, {
      prior: Reference.fromBlob(prior.object),
      root: Reference.fromBlob(rootKey.object),
      agents: [],
      at,
    });
    const object = objectReading(
      ...signedIdentity.blobs,
      ...(await readClosureBlobs(rootKey.object)),
      ...(await readClosureBlobs(prior.object)),
    );
    await expect(signedIdentities.read(object)).rejects.toThrow(error);
  });

  it.each<[string, (other: SignedIdentity) => SignedIdentity | undefined]>([
    ["another identity version", (other) => other],
    ["none", () => undefined],
  ])("is refused when it is given %s, not the one its object names", async (_, given) => {
    const first = await publish(root, { at: 1_000 });
    const other = await publish(root, { at: 1_500 });
    const rootKey = keys.encode(root.publicKey);
    const object = encodeObject(identitySchema, {
      prior: Reference.fromBlob(first.object),
      root: Reference.fromBlob(rootKey.object),
      agents: [],
      at: 2_000,
    });
    expect(() => new Identity(object, given(other), rootKey, [])).toThrow(/does not follow/);
  });

  it("is refused without the blobs of the identity version it follows", async () => {
    const first = await publish(root, { at: 1_000 });
    const second = await publish(root, { prior: first, at: 2_000 });
    const without = (await readClosureBlobs(second.object)).filter((blob) => blob.link !== first.link);
    await expect(signedIdentities.read(objectReading(second.object, ...without))).rejects.toThrow(/no blob is given/);
  });

  it("is refused when its root did not sign the identity version it follows", async () => {
    const first = await publish(root, { at: 1_000 });
    const forged = encodeSignedIdentityBlob({
      identity: Reference.fromBlob(first.identity.object),
      signature: await signer(eip191, 9).sign(SigningText.fromIdentity(first.identity.link)),
    });
    const rootKey = keys.encode(root.publicKey);
    const second = await signedFrom(root, {
      prior: new BareLink(forged.link),
      root: Reference.fromBlob(rootKey.object),
      agents: [],
      at: 2_000,
    });
    await expect(
      signedIdentities.read(objectReading(...second.blobs, forged, ...(await readClosureBlobs(first.object)))),
    ).rejects.toThrow(/did not sign/);
  });
});

describe("the implementation of the signed identity schema", () => {
  const root = signer(ed25519, 4);
  const read = async (blob: DecodedObject, blobs: readonly Blob[]) =>
    signedIdentities.implementation.read(
      new DataObject(new TaggedObject(blob, new ExtendedScope(emptyScope, blobs)), signedIdentitySchema),
    );

  it("reads a signed identity as verifying it does", async () => {
    const signedIdentity = await publish(root, { prior: await publish(root, { at: 500 }), at: 1_000 });
    const blobs = await readClosureBlobs(signedIdentity.object);
    expect(await read(signedIdentity.object, blobs)).toEqual(await signedIdentities.verify(signedIdentity.object));
  });

  it("refuses a signed identity that another key signed", async () => {
    const { identity, object } = await publish(root, { at: 1_000 });
    const blobs = await readClosureBlobs(object);
    const forgedBlob = encodeSignedIdentityBlob({
      identity: Reference.fromBlob(identity.object),
      signature: await signer(ed25519, 9).sign(SigningText.fromIdentity(identity.link)),
    });
    await expect(read(forgedBlob, blobs)).rejects.toThrow(/did not sign/);
  });

  it("refuses a signed identity without the blob of its identity, by an error that has its link", async () => {
    const signedIdentity = await publish(root, { at: 1_000 });
    const error = await read(signedIdentity.object, []).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(AbsentBlob);
    expect(error).toHaveProperty("link", signedIdentity.identity.link);
  });
});
