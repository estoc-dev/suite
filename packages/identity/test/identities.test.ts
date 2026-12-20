import {
  AbsentBlob,
  Blob,
  Closure,
  DataObject,
  digestOf,
  encodeObject,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { array, bytes, link, optional, schema, unixMilliseconds } from "@estoc/schema";
import { bytesToHex } from "@noble/hashes/utils.js";
import { assert, describe, expect, it, vi } from "vitest";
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
  SoftwareSigner,
  signedIdentitySchema,
  solanaOffchain,
} from "../src/index.ts";
import { SignedIdentity } from "../src/signed-identity.ts";
import { byLink, schemes, sortedLinksOf } from "./fixtures.ts";

const { keys, identities, signedIdentities, publish } = identityKit;

const signer = (scheme: CurveScheme, fill = 1) => SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));
const key = (scheme: CurveScheme, fill = 1) => signer(scheme, fill).publicKey;
const encodeIdentityBlob = (data: ValueMap) =>
  new Blob(objectFormat.encode(new ObjectValue(identities.schema.link, data)));
const encodeSignedIdentityBlob = (data: ValueMap) =>
  new Blob(objectFormat.encode(new ObjectValue(signedIdentities.schema.link, data)));
// why: a signed identity's identity is read before its root's signature is verified, so one that
// names an identity that does not read is refused for the identity, whatever its signature.
const wrapWithEmptySignature = (identity: Link<unknown>) =>
  encodeSignedIdentityBlob({ identity: new LinkValue(identity), signature: new Uint8Array() });
const readFrom = (blob: Blob, ...blobs: Blob[]) => {
  const signedIdentityBlob = wrapWithEmptySignature(blob.link);
  return signedIdentities.read(signedIdentityBlob.link, byLink([signedIdentityBlob, blob, ...blobs]));
};
const signedFrom = async (root: SoftwareSigner, data: ValueMap) => {
  const blob = encodeIdentityBlob(data);
  const signedIdentityBlob = encodeSignedIdentityBlob({
    identity: new LinkValue(blob.link),
    signature: await root.sign(digestOf(blob.link)),
  });
  return { link: signedIdentityBlob.link, blobs: [signedIdentityBlob, blob] };
};
const linksOf = (blobs: readonly Blob[]) => blobs.map((blob) => blob.link);

describe("an identity", () => {
  it("names its root by the link of the root's object, and holds its agents and its at", () => {
    const identity = identities.encode(key(ed25519), { at: 1_000 });
    expect(identity.object.data).toEqual({
      root: new LinkValue(keys.encode(key(ed25519)).link),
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
    expect(plain.object.descriptor).toBe(solana.object.descriptor);
    expect(plain.link).not.toBe(solana.link);
  });

  it("has its root and its agents sign for it, and no other key, as it is read", async () => {
    const signedIdentity = await publish(signer(ed25519), { agents: [key(ed25519, 2)] });
    const { identity } = await signedIdentities.read(signedIdentity.link, byLink(signedIdentity.blobs));
    expect(identity.hasSigner(identity.root)).toBe(true);
    expect(identity.hasSigner(keys.encode(key(ed25519, 2)))).toBe(true);
    expect(identity.hasSigner(keys.encode(key(ed25519, 3)))).toBe(false);
  });

  it("carries as its blobs its object, its root's, and the closures of their schemas, each once", async () => {
    const identity = identities.encode(key(eip191), { at: 0 });
    expect(linksOf(identity.blobs)).toEqual([
      identity.link,
      identitySchema.link,
      schemaRoot.link,
      identity.root.link,
      identity.root.object.descriptor,
    ]);
  });

  it("is refused without the blob of its root", async () => {
    await expect(readFrom(identities.encode(key(ed25519), { at: 0 }).object)).rejects.toThrow(/no blob is given/);
  });

  it("is refused when its root is not a key", async () => {
    const other = identities.encode(key(ed25519), { at: 0 });
    await expect(
      readFrom(encodeIdentityBlob({ root: new LinkValue(other.link), agents: [], at: 0 }), other.object),
    ).rejects.toThrow(`${identitySchema.link} is not a schema read here`);
  });

  it.each<[string, (root: LinkValue<unknown>) => ValueMap]>([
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
    await expect(readFrom(encodeIdentityBlob(data(new LinkValue(root.link))), ...root.blobs)).rejects.toThrow(
      /does not fit/,
    );
  });

  it("is refused when its object does not link to the root it is given", () => {
    const object = encodeObject(identitySchema, {
      root: new LinkValue(keys.encode(key(ed25519)).link),
      agents: [],
      at: 0,
    });
    expect(() => new Identity(object, undefined, keys.encode(key(ed25519, 2)), [])).toThrow(
      /does not link to .* as its root/,
    );
  });

  it("is refused when it is written to another schema", async () => {
    const other = keys.encode(key(ed25519));
    await expect(readFrom(other.object)).rejects.toThrow(`the object is written to ${other.object.descriptor}`);
  });

  it("is not read of an object written to another schema of the same fields", async () => {
    const root = keys.encode(key(ed25519));
    const draftSchema = schema("Draft", {
      prior: optional(link()),
      root: link(),
      agents: array(link()),
      at: unixMilliseconds(),
    });
    const draft = encodeObject(draftSchema, { root: new LinkValue(root.link), agents: [], at: 0 });
    // @ts-expect-error: an object of Draft is not one of Identity.
    await expect(identities.read(draft, undefined, byLink(root.blobs))).rejects.toThrow(
      `an identity is written to ${identitySchema.link}`,
    );
  });

  it("is refused when the reader gives another blob for its link", async () => {
    const identity = identities.encode(key(ed25519), { at: 0 });
    const other = identities.encode(key(ed25519, 2), { at: 0 });
    const signedIdentityBlob = wrapWithEmptySignature(identity.link);
    const reader = new Map([
      [signedIdentityBlob.link, signedIdentityBlob],
      [identity.link, other.object],
    ]);
    await expect(signedIdentities.read(signedIdentityBlob.link, reader)).rejects.toThrow(/another blob/);
  });
});

describe("a signed identity", () => {
  const readSignedFrom = (blob: Blob, ...blobs: readonly Blob[]) =>
    signedIdentities.read(blob.link, byLink([blob, ...blobs]));
  const signedBy = async (by: SoftwareSigner, identity = identities.encode(by.publicKey, { at: 0 })) => ({
    identity: new LinkValue(identity.link),
    signature: await by.sign(digestOf(identity.link)),
  });

  it("is refused by verify when it is written to another schema", async () => {
    const otherSchema = schema("Another", { identity: link(), signature: bytes() });
    const by = signer(ed25519);
    const object = encodeObject(otherSchema, await signedBy(by));
    await expect(
      // @ts-expect-error: an object of Another is not one of Signed Identity.
      signedIdentities.verify(object, byLink(identities.encode(by.publicKey, { at: 0 }).blobs)),
    ).rejects.toThrow(/a signed identity is written to/);
  });

  it.each(schemes)("published by a $name root reads back from its blobs with its identity", async (scheme) => {
    const signedIdentity = await publish(signer(scheme), { at: 1_000 });
    const read = await signedIdentities.read(signedIdentity.link, byLink(signedIdentity.blobs));
    expect(read.link).toBe(signedIdentity.link);
    expect(read.identity).toEqual(identities.encode(key(scheme), { at: 1_000 }));
    expect(isSameKey(read.identity.root, key(scheme))).toBe(true);
    expect(read.signature).toEqual(signedIdentity.signature);
  });

  it("carries as its blobs its object, the closure of its schema, and its identity's, each once", async () => {
    const signedIdentity = await publish(signer(ed25519));
    expect(linksOf(signedIdentity.blobs)).toEqual([
      signedIdentity.link,
      signedIdentitySchema.link,
      schemaRoot.link,
      ...linksOf(signedIdentity.identity.blobs).filter((link) => link !== schemaRoot.link),
    ]);
  });

  it.each(schemes)(
    "published by a $name root carries its closure as its blobs, each once, and nothing else",
    async (scheme) => {
      const { link, blobs } = await publish(signer(scheme));
      const closure = await Closure.readFrom(byLink(blobs), link);
      expect(sortedLinksOf(blobs)).toEqual(sortedLinksOf(closure.blobs.values()));
    },
  );

  it("is refused when another key signed it", async () => {
    const identity = identities.encode(key(ed25519), { at: 0 });
    const blob = encodeSignedIdentityBlob(await signedBy(signer(ed25519, 2), identity));
    await expect(readSignedFrom(blob, ...identity.blobs)).rejects.toThrow(/did not sign/);
  });

  it("is refused when it names another identity than its root signed", async () => {
    const other = identities.encode(key(ed25519, 2), { at: 0 });
    const data = { ...(await signedBy(signer(ed25519))), identity: new LinkValue(other.link) };
    await expect(readSignedFrom(encodeSignedIdentityBlob(data), ...other.blobs)).rejects.toThrow(/did not sign/);
  });

  it("is refused when its object does not link to the identity it is given", async () => {
    const by = signer(ed25519);
    const identity = identities.encode(by.publicKey, { at: 0 });
    const other = identities.encode(by.publicKey, { at: 1 });
    const object = encodeObject(signedIdentitySchema, {
      ...(await signedBy(by, identity)),
      identity: new LinkValue(other.link),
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
    await expect(readSignedFrom(blob, ...identity.blobs)).rejects.toThrow(/does not fit/);
  });

  it("is at the time it is given", async () => {
    const { identity } = await publish(signer(ed25519), { at: 1_767_225_600_000 });
    expect(identity.at).toBe(1_767_225_600_000);
  });

  it("is at the time of the clock when it is given none", async () => {
    vi.useFakeTimers({ now: new Date("2026-10-30T12:00:00Z"), toFake: ["Date"] });
    try {
      const { identity } = await publish(signer(ed25519));
      expect(identity.at).toBe(Date.parse("2026-10-30T12:00:00Z"));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the agents of an identity", () => {
  it("read back from its blobs in the order its root lists them", async () => {
    const agents = [key(ed25519, 3), key(solanaOffchain, 2), key(eip191, 4)];
    const signedIdentity = await publish(signer(eip191), { agents });
    const read = await signedIdentities.read(signedIdentity.link, byLink(signedIdentity.blobs));
    expect(read.identity).toEqual(signedIdentity.identity);
    expect(isSameKey(read.identity.root, key(eip191))).toBe(true);
    expect(read.identity.agents.map(({ link }) => link)).toEqual(agents.map((agent) => keys.encode(agent).link));
  });

  it("are named by the links of their objects", async () => {
    const { identity } = await publish(signer(ed25519), { agents: [key(ed25519, 2)], at: 1_000 });
    expect(identity.object.data).toEqual({
      root: new LinkValue(keys.encode(key(ed25519)).link),
      agents: [new LinkValue(keys.encode(key(ed25519, 2)).link)],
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

  it("in another scheme than the root are carried with each blob of the closure once, and nothing else", async () => {
    const signedIdentity = await publish(signer(eip191), { agents: [key(ed25519, 2), key(ed25519, 3)] });
    const links = linksOf(signedIdentity.identity.blobs);
    expect(new Set(links).size).toBe(links.length);
    const closure = await Closure.readFrom(byLink(signedIdentity.blobs), signedIdentity.link);
    expect(sortedLinksOf(signedIdentity.blobs)).toEqual(sortedLinksOf(closure.blobs.values()));
  });

  it("are carried with the root and the closures of their schemas, each once", async () => {
    const { identity } = await publish(signer(eip191), { agents: [key(ed25519, 2), key(ed25519, 3)] });
    const [first, second] = identity.agents;
    assert.exists(first);
    assert.exists(second);
    expect(linksOf(identity.blobs)).toEqual([
      identity.link,
      identitySchema.link,
      schemaRoot.link,
      identity.root.link,
      identity.root.object.descriptor,
      first.link,
      first.object.descriptor,
      second.link,
    ]);
  });

  it("are refused when one is not a key", async () => {
    const root = keys.encode(key(ed25519));
    const other = identities.encode(key(ed25519, 2), { at: 0 });
    const blob = encodeIdentityBlob({ root: new LinkValue(root.link), agents: [new LinkValue(other.link)], at: 0 });
    await expect(readFrom(blob, ...root.blobs, other.object)).rejects.toThrow(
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
      root: new LinkValue(root.link),
      agents: [2, 3].map((fill) => new LinkValue(keys.encode(key(ed25519, fill)).link)),
      at: 0,
    });
    const agents = fills.map((fill) => keys.encode(key(ed25519, fill)));
    expect(() => new Identity(object, undefined, root, agents)).toThrow(/links to other agents than it is given/);
  });

  it("can be none", async () => {
    const signedIdentity = await publish(signer(ed25519), { agents: [] });
    const read = await signedIdentities.read(signedIdentity.link, byLink(signedIdentity.blobs));
    expect(read.identity.agents).toEqual([]);
  });
});

describe("an identity that follows another", () => {
  const root = signer(eip191);

  it("names the signed identity it follows, and reads back from its blobs with it", async () => {
    const first = await publish(root, { at: 1_000 });
    const second = await publish(root, { prior: first, agents: [key(ed25519, 2)], at: 2_000 });
    expect(second.identity.object.data.prior).toEqual(new LinkValue(first.link));
    const read = await signedIdentities.read(second.link, byLink(second.blobs));
    expect(read.identity.prior?.link).toBe(first.link);
    expect(read.identity.prior?.identity).toEqual(first.identity);
  });

  it("carries the closure of every identity version it follows, each blob once, and nothing else", async () => {
    const first = await publish(root, { agents: [key(ed25519, 2)], at: 1_000 });
    const second = await publish(root, { prior: first, agents: [key(ed25519, 3)], at: 2_000 });
    const third = await publish(root, { prior: second, at: 3_000 });
    const links = linksOf(third.identity.blobs);
    expect(new Set(links).size).toBe(links.length);
    expect(links).toEqual(expect.arrayContaining([first.link, second.link, ...linksOf(first.blobs)]));
    const closure = await Closure.readFrom(byLink(third.blobs), third.link);
    expect(sortedLinksOf(third.blobs)).toEqual(sortedLinksOf(closure.blobs.values()));
  });

  it.each<[string, PublicKey, number, RegExp]>([
    ["an identity version of another root", key(ed25519, 2), 2_000, /has another root/],
    ["an identity version at the same at", key(eip191), 1_000, /is not later/],
  ])("is refused before its root is asked to sign when it follows %s", async (_, rootKey, at, error) => {
    const prior = await publish(root, { at: 1_000 });
    const sign = vi.fn(async () => new Uint8Array(64));
    await expect(publish({ publicKey: rootKey, sign }, { prior, at })).rejects.toThrow(error);
    expect(sign).not.toHaveBeenCalled();
  });

  it.each<[string, SoftwareSigner, number, RegExp]>([
    ["an identity version of another root", signer(ed25519, 2), 2_000, /has another root/],
    ["a later identity version", root, 500, /is not later/],
  ])("is refused as it is read when it follows %s", async (_, by, at, error) => {
    const prior = await publish(root, { at: 1_000 });
    const rootKey = keys.encode(by.publicKey);
    const signedIdentity = await signedFrom(by, {
      prior: new LinkValue(prior.link),
      root: new LinkValue(rootKey.link),
      agents: [],
      at,
    });
    const reader = byLink([...signedIdentity.blobs, ...rootKey.blobs, ...prior.blobs]);
    await expect(signedIdentities.read(signedIdentity.link, reader)).rejects.toThrow(error);
  });

  it.each<[string, (other: SignedIdentity) => SignedIdentity | undefined]>([
    ["another identity version", (other) => other],
    ["none", () => undefined],
  ])("is refused when it is given %s, not the one its object names", async (_, given) => {
    const first = await publish(root, { at: 1_000 });
    const other = await publish(root, { at: 1_500 });
    const rootKey = keys.encode(root.publicKey);
    const object = encodeObject(identitySchema, {
      prior: new LinkValue(first.link),
      root: new LinkValue(rootKey.link),
      agents: [],
      at: 2_000,
    });
    expect(() => new Identity(object, given(other), rootKey, [])).toThrow(/does not follow/);
  });

  it("is refused without the blobs of the identity version it follows", async () => {
    const first = await publish(root, { at: 1_000 });
    const second = await publish(root, { prior: first, at: 2_000 });
    const without = second.blobs.filter((blob) => blob.link !== first.link);
    await expect(signedIdentities.read(second.link, byLink(without))).rejects.toThrow(/no blob is given/);
  });

  it("is refused when its root did not sign the identity version it follows", async () => {
    const first = await publish(root, { at: 1_000 });
    const forged = encodeSignedIdentityBlob({
      identity: new LinkValue(first.identity.link),
      signature: await signer(eip191, 9).sign(digestOf(first.identity.link)),
    });
    const rootKey = keys.encode(root.publicKey);
    const second = await signedFrom(root, {
      prior: new LinkValue(forged.link),
      root: new LinkValue(rootKey.link),
      agents: [],
      at: 2_000,
    });
    await expect(signedIdentities.read(second.link, byLink([...second.blobs, forged, ...first.blobs]))).rejects.toThrow(
      /did not sign/,
    );
  });
});

describe("the implementation of the signed identity schema", () => {
  const root = signer(ed25519, 4);
  const read = async (blob: Blob, blobs: readonly Blob[]) =>
    signedIdentities.implementation.read(new DataObject(new TaggedObject(blob), signedIdentitySchema), byLink(blobs));

  it("reads a signed identity as verifying it does", async () => {
    const signedIdentity = await publish(root, { prior: await publish(root, { at: 500 }), at: 1_000 });
    expect(await read(signedIdentity.object, signedIdentity.blobs)).toEqual(
      await signedIdentities.verify(signedIdentity.object, byLink(signedIdentity.blobs)),
    );
  });

  it("refuses a signed identity that another key signed", async () => {
    const { identity, blobs } = await publish(root, { at: 1_000 });
    const forgedBlob = encodeSignedIdentityBlob({
      identity: new LinkValue(identity.link),
      signature: await signer(ed25519, 9).sign(digestOf(identity.link)),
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
