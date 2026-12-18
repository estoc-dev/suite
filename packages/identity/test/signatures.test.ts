import {
  AbsentBlob,
  Blob,
  DataObject,
  digestOf,
  encodeObject,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
  type Reader,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it, test } from "vitest";
import {
  type CurveScheme,
  ed25519,
  eip191,
  identityKit,
  isSameKey,
  type Signature,
  type SignatureData,
  type SignedIdentityObject,
  type Signer,
  SoftwareSigner,
  signatureSchema,
  solanaOffchain,
} from "../src/index.ts";
import { blobOf, byLink as blobsByLink, dataOf, descriptorOf, schemes } from "./fixtures.ts";

const { identities, keys, signatures, publish } = identityKit;
const verifySignature = async (blob: Blob, blobs: Reader = new Map()) =>
  signatures.verify(new DataObject(new TaggedObject(blob), signatureSchema), blobs);

const signer = (scheme: CurveScheme, fill = 1) => SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));
const key = (scheme: CurveScheme, fill = 1) => signer(scheme, fill).key;
const encodeSignature = (signature: Signature, data: ValueMap) =>
  new Blob(objectFormat.encode(new ObjectValue(descriptorOf(signature), data)));
const rewriteSignature = (signature: Signature, change: ValueMap) =>
  encodeSignature(signature, { ...dataOf(signature), ...change });
const linksOf = (blobs: readonly Blob[]) => blobs.map((blob) => blob.link);
const byLink = (...identities: SignedIdentityObject[]) => blobsByLink(identities.flatMap(({ blobs }) => blobs));
const identityOf = (signature: Signature) => byLink(signature.signedIdentity);
const sign = async (object: { readonly link: Link<unknown> }, by: Signer) =>
  signatures.sign(object, by, await publish(by, { at: 0 }));

const note = schema("Note", { text: string() });
const hello = encodeObject(note, { text: "hello" });
const goodbye = encodeObject(note, { text: "goodbye" });

describe("a signature", () => {
  it.each(schemes)("by a $name key reads back with its identity and object", async (scheme) => {
    const by = signer(scheme);
    const signature = await sign(hello, by);
    const read = await verifySignature(blobOf(signature), identityOf(signature));
    expect(read.signedIdentity).toEqual(signature.signedIdentity);
    expect(read.signedIdentity.identity).toEqual(identities.encode(by.key, { at: 0 }));
    expect(read.object).toBe(hello.link);
    expect(read.signature).toEqual(signature.signature);
    expect(read.link).toBe(signature.link);
  });

  it("is refused when its signature is changed", async () => {
    const signature = await sign(hello, signer(ed25519));
    const changed = signature.signature.map((byte, at, bytes) => (at === bytes.length - 1 ? byte ^ 1 : byte));
    await expect(
      verifySignature(rewriteSignature(signature, { signature: changed }), identityOf(signature)),
    ).rejects.toThrow();
  });

  it("is refused when it names another identity, even the same key in another scheme", async () => {
    const signature = await sign(hello, signer(ed25519));
    for (const other of [await publish(signer(ed25519, 2)), await publish(signer(solanaOffchain))]) {
      await expect(
        verifySignature(rewriteSignature(signature, { signedIdentity: new LinkValue(other.link) }), byLink(other)),
      ).rejects.toThrow(/does not verify/);
    }
  });

  it("is refused when it names another object", async () => {
    const signature = await sign(hello, signer(eip191));
    await expect(
      verifySignature(rewriteSignature(signature, { object: new LinkValue(goodbye.link) }), identityOf(signature)),
    ).rejects.toThrow();
  });

  it("carries as its blobs its object, the closure of its schema, and its signed identity's, each once", async () => {
    const signature = await sign(hello, signer(ed25519));
    expect(linksOf(signature.blobs)).toEqual([
      signature.link,
      signatureSchema.link,
      schemaRoot.link,
      ...linksOf(signature.signedIdentity.blobs).filter((link) => link !== schemaRoot.link),
    ]);
  });

  it("over a note reads back from its blobs alone, which do not hold the note", async () => {
    const signature = await sign(hello, signer(eip191));
    expect(await signatures.read(signature.link, blobsByLink(signature.blobs))).toEqual(signature);
    expect(linksOf(signature.blobs)).not.toContain(hello.link);
  });

  it("is refused without the blobs of its identity", async () => {
    const signature = await sign(hello, signer(ed25519));
    await expect(verifySignature(blobOf(signature))).rejects.toThrow(/no blob is given/);
  });

  it.each<[string, (fields: SignatureData) => ValueMap]>([
    ["its signature in hex, which is a string", (f) => ({ ...f, signature: bytesToHex(f.signature) })],
    ["its object named by the bytes of its hash, which are no link", (f) => ({ ...f, object: digestOf(hello.link) })],
    ["its object's link as a bare string", (f) => ({ ...f, object: hello.link })],
    ["a field besides signedIdentity, key, object and signature", (f) => ({ ...f, role: "buyer" })],
    ["no signature", ({ signature: _, ...f }) => f],
    ["no key", ({ key: _, ...f }) => f],
    ["its key named by the bytes of its public key, which are no link", (f) => ({ ...f, key: key(ed25519).publicKey })],
    ["its object named by a map that holds its link", (f) => ({ ...f, object: { link: hello.link } })],
    [
      "an identity written in place of the link to its signed identity",
      (f) => ({ ...f, signedIdentity: dataOf(identities.encode(signer(ed25519).key, { at: 0 })) }),
    ],
    [
      "its identity in place of its signed identity",
      (f) => ({ ...f, signedIdentity: new LinkValue(identities.encode(signer(ed25519).key, { at: 0 }).link) }),
    ],
  ])("is refused with %s", async (_, change) => {
    const signature = await sign(hello, signer(ed25519));
    const fields = new DataObject(new TaggedObject(blobOf(signature)), signatureSchema).data;
    await expect(verifySignature(encodeSignature(signature, change(fields)), identityOf(signature))).rejects.toThrow();
  });

  it.each<[string, (signature: Signature) => Blob]>([
    [
      "written to another schema",
      (signature) => new Blob(objectFormat.encode(new ObjectValue(note.link, dataOf(signature)))),
    ],
  ])("is refused as an object %s", async (_, change) => {
    const signature = await sign(hello, signer(ed25519));
    await expect(verifySignature(change(signature), identityOf(signature))).rejects.toThrow();
  });

  it("is refused with a byte after it", async () => {
    const signature = await sign(hello, signer(ed25519));
    await expect(
      verifySignature(new Blob(Uint8Array.of(...blobOf(signature).bytes, 0)), identityOf(signature)),
    ).rejects.toThrow();
  });

  it("reads as an object written to the signature schema, which does not verify it", async () => {
    for (const scheme of schemes) {
      const signature = await sign(hello, signer(scheme));
      expect(new DataObject(new TaggedObject(blobOf(signature)), signatureSchema).link).toBe(signature.link);
    }
    const signature = await sign(hello, signer(ed25519));
    const unverified = rewriteSignature(signature, { object: new LinkValue(goodbye.link) });
    expect(new DataObject(new TaggedObject(unverified), signatureSchema).data).toMatchObject({
      object: new LinkValue(goodbye.link),
    });
    await expect(verifySignature(unverified, identityOf(signature))).rejects.toThrow(/does not verify/);
  });
});

describe("a signature by an agent", () => {
  it("by the second agent reads back with that agent as its key, which it names by a link", async () => {
    const signedIdentity = await publish(signer(ed25519), { agents: [key(ed25519, 2), key(ed25519, 3)] });
    const signature = await signatures.sign(hello, signer(ed25519, 3), signedIdentity);
    const read = await verifySignature(blobOf(signature), identityOf(signature));
    expect(read.signedIdentity).toEqual(signedIdentity);
    expect(read.key).toEqual(signedIdentity.identity.agents[1]);
    expect(dataOf(read).key).toEqual(new LinkValue(keys.encode(key(ed25519, 3)).link));
    expect(read.signature).toEqual(await signer(ed25519, 3).sign(digestOf(hello.link), digestOf(signedIdentity.link)));
  });

  it("in another scheme than its root is read in the agent's scheme", async () => {
    const signedIdentity = await publish(signer(eip191), { agents: [key(ed25519, 2)] });
    const signature = await signatures.sign(hello, signer(ed25519, 2), signedIdentity);
    const read = await verifySignature(blobOf(signature), identityOf(signature));
    expect(isSameKey(read.key, key(ed25519, 2))).toBe(true);
  });

  it.each<[string, ValueMap]>([
    ["another agent's key", { key: new LinkValue(keys.encode(key(ed25519, 2)).link) }],
    ["the root's key", { key: new LinkValue(keys.encode(key(ed25519)).link) }],
    ["a key that its identity does not list", { key: new LinkValue(keys.encode(key(ed25519, 4)).link) }],
    ["its own key in another scheme", { key: new LinkValue(keys.encode(key(solanaOffchain, 3)).link) }],
    ["no bytes of a signature", { signature: new Uint8Array() }],
  ])("is refused with %s", async (_, change) => {
    const signedIdentity = await publish(signer(ed25519), { agents: [key(ed25519, 2), key(ed25519, 3)] });
    const signature = await signatures.sign(hello, signer(ed25519, 3), signedIdentity);
    const blob = rewriteSignature(signature, change);
    await expect(verifySignature(blob, identityOf(signature))).rejects.toThrow(/does not verify/);
  });

  it("made for one identity does not verify for another that lists the same agent", async () => {
    const agent = signer(ed25519, 3);
    const signedIdentity = await publish(signer(ed25519), { agents: [agent.key] });
    const signature = await signatures.sign(hello, agent, signedIdentity);
    const other = await publish(signer(ed25519, 2), { agents: [agent.key] });
    await expect(
      verifySignature(rewriteSignature(signature, { signedIdentity: new LinkValue(other.link) }), byLink(other)),
    ).rejects.toThrow(/does not verify/);
  });
});

describe("a signature by a root", () => {
  const [wallet, laptop] = [signer(eip191), signer(ed25519, 2)];

  it("names the root's key, as one by an agent names the agent's", async () => {
    const signedIdentity = await publish(wallet, { agents: [laptop.key] });
    const signature = await signatures.sign(hello, wallet, signedIdentity);
    const read = await verifySignature(blobOf(signature), identityOf(signature));
    expect(read.key).toEqual(signedIdentity.identity.root);
    expect(dataOf(read).key).toEqual(new LinkValue(signedIdentity.identity.root.link));
  });
});

describe("what a signature signs", () => {
  it("is the signed identity it names, not only its root and the key of its agent", async () => {
    const [root, agent] = [signer(ed25519), signer(ed25519, 3)];
    const signedIdentity = await publish(root, { agents: [agent.key, key(ed25519, 2)] });
    const other = await publish(root, { agents: [agent.key] });
    const signature = await signatures.sign(hello, agent, signedIdentity);
    expect((await verifySignature(blobOf(signature), identityOf(signature))).link).toBe(signature.link);
    await expect(
      verifySignature(rewriteSignature(signature, { signedIdentity: new LinkValue(other.link) }), byLink(other)),
    ).rejects.toThrow(/does not verify/);
  });

  it("is not the object alone, as a root signs an identity", async () => {
    const by = signer(ed25519);
    const signature = await sign(hello, by);
    const bare = await by.sign(digestOf(hello.link));
    await expect(
      verifySignature(rewriteSignature(signature, { signature: bare }), identityOf(signature)),
    ).rejects.toThrow(/does not verify/);
  });

  it("is not met by the root's signature over its identity", async () => {
    const signedIdentity = await publish(signer(ed25519));
    const signature = await signatures.sign(hello, signer(ed25519), signedIdentity);
    const recast = rewriteSignature(signature, {
      object: new LinkValue(signedIdentity.identity.link),
      signature: signedIdentity.signature,
    });
    await expect(verifySignature(recast, byLink(signedIdentity))).rejects.toThrow(/does not verify/);
  });
});

describe("the implementation of the signature schema", () => {
  const read = async (blob: Blob, blobs: Reader = new Map()) =>
    signatures.implementation.read(new DataObject(new TaggedObject(blob), signatureSchema), blobs);

  it("reads a signature as verifying it does", async () => {
    const signature = await sign(hello, signer(ed25519));
    const blobs = identityOf(signature);
    expect(await read(blobOf(signature), blobs)).toEqual(await verifySignature(blobOf(signature), blobs));
  });

  it("reads a signature by an agent of the identity version it carries, though the reader gives a later one that does not list it", async () => {
    const [wallet, laptop] = [signer(eip191), signer(ed25519, 2)];
    const first = await publish(wallet, { agents: [laptop.key], at: 1_000 });
    const later = await publish(wallet, { prior: first, at: 2_000 });
    const signature = await signatures.sign(hello, laptop, first);
    expect((await read(blobOf(signature), byLink(first, later))).link).toBe(signature.link);
  });

  it("refuses a signature that does not verify", async () => {
    const signature = await sign(hello, signer(ed25519));
    const unverified = rewriteSignature(signature, { object: new LinkValue(goodbye.link) });
    await expect(read(unverified, identityOf(signature))).rejects.toThrow(/does not verify/);
  });

  it("refuses a signature without the blob of its signed identity, by an error that has its link", async () => {
    const signature = await sign(hello, signer(ed25519));
    const error = await read(blobOf(signature)).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(AbsentBlob);
    expect(error).toHaveProperty("link", signature.signedIdentity.link);
  });
});

describe("a signer", () => {
  const root = signer(ed25519);
  const agent = signer(ed25519, 2);

  it("signs by an identity version that lists its key as the root or an agent, and by no other", async () => {
    const signedIdentity = await publish(root, { agents: [agent.key] });
    const signatureBy = (by: Signer) => signatures.sign(hello, by, signedIdentity);
    expect((await signatureBy(root)).key).toBe(signedIdentity.identity.root);
    expect((await signatureBy(agent)).key).toBe(signedIdentity.identity.agents[0]);
    await expect(signatureBy(signer(ed25519, 3))).rejects.toThrow(/does not sign for/);
    await expect(signatureBy(signer(solanaOffchain))).rejects.toThrow(/does not sign for/);
  });

  it("gives no signature that does not verify for its key", async () => {
    const signedIdentity = await publish(agent);
    const wrong: Signer = { key: agent.key, sign: (digest, by) => root.sign(digest, by) };
    await expect(signatures.sign(hello, wrong, signedIdentity)).rejects.toThrow(/does not verify/);
  });

  it("signs by the identity versions that list its key, and by none before it was listed or after it was removed", async () => {
    const first = await publish(root, { at: 1_000 });
    const listing = await publish(root, { prior: first, agents: [agent.key], at: 2_000 });
    const removal = await publish(root, { prior: listing, at: 3_000 });
    await expect(signatures.sign(hello, agent, first)).rejects.toThrow(
      `the signer's key does not sign for ${first.identity.link}`,
    );
    const signature = await signatures.sign(hello, agent, listing);
    expect(isSameKey(signature.key, agent.key)).toBe(true);
    expect(signature.signedIdentity.link).toBe(listing.link);
    await expect(signatures.sign(hello, agent, removal)).rejects.toThrow(/does not sign for/);
  });
});

test("a signature's bytes do not read as an object of another schema, nor an object's as a signature", async () => {
  const signature = await sign(hello, signer(ed25519));
  expect(() => new DataObject(new TaggedObject(blobOf(signature)), note)).toThrow();
  expect(() => new DataObject(hello, signatures.schema)).toThrow();
  expect(() => new DataObject(note, signatures.schema)).toThrow();
});
