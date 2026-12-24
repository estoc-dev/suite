import {
  AbsentBlob,
  type Blob,
  DataObject,
  DecodedObject,
  decodeBlob,
  digestOf,
  ExtendedScope,
  encodeObject,
  ObjectValue,
  objectFormat,
  PlainBlob,
  Reference,
  type Scope,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { bytes, link, schema, string } from "@estoc/schema";
import { bytesToHex, concatBytes } from "@noble/hashes/utils.js";
import { describe, expect, expectTypeOf, it, test, vi } from "vitest";
import {
  type CurveScheme,
  curveScheme,
  ed25519,
  ed25519Curve,
  eip191,
  identityKit,
  isSameKey,
  loadIdentity,
  type PublicKey,
  type SignatureData,
  type SignedIdentity,
  type Signer,
  SigningText,
  SoftwareSigner,
  signatureSchema,
  solanaOffchain,
} from "../src/index.ts";
import { Signature } from "../src/signature.ts";
import { objectReading, publish, readClosureBlobs, readFromClosureOf, schemes, sortedLinksOf } from "./fixtures.ts";

const noBlobs: Scope = { get: async () => undefined };

const { identities, keys, signatures } = identityKit;
const verifySignature = async (blob: Blob, blobs: Scope | Promise<Scope> = noBlobs) =>
  signatures.verify(new DataObject(new TaggedObject(blob, await blobs), signatureSchema));

const signer = (scheme: CurveScheme, fill = 1) => SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));
const key = (scheme: CurveScheme, fill = 1) => signer(scheme, fill).publicKey;
const encodeSignatureBytes = (signingKey: PublicKey, schemeSignature: Uint8Array) =>
  concatBytes(digestOf(keys.encode(signingKey).link), schemeSignature);
const encodeSignature = (data: ValueMap) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(signatureSchema.link, data)));
const rewriteSignature = (signature: Signature, change: ValueMap) =>
  encodeSignature({ ...signature.object.data, ...change });
const byLink = async (...identities: SignedIdentity[]) =>
  new ExtendedScope(noBlobs, (await Promise.all(identities.map(({ object }) => readClosureBlobs(object)))).flat());
const identityOf = (signature: Signature) => byLink(signature.signedIdentity);
const sign = async (object: Blob, by: Signer) => signatures.sign(object, by, await publish(by, { at: 0 }));

const note = schema("Note", { text: string() });
const hello = encodeObject(note, { text: "hello" });
const goodbye = encodeObject(note, { text: "goodbye" });

describe("a signature", () => {
  it.each(schemes)("by a $name key reads back with its identity and object", async (scheme) => {
    const by = signer(scheme);
    const signature = await sign(hello, by);
    const read = await verifySignature(signature.object, identityOf(signature));
    expect(read.signedIdentity).toEqual(signature.signedIdentity);
    expect(read.signedIdentity.identity).toEqual(identities.encode(by.publicKey, { at: 0 }));
    expect(read.signedObject).toBe(hello.link);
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

  it("is refused when it names another identity, even one with the same root bytes in another scheme", async () => {
    const signature = await sign(hello, signer(ed25519));
    for (const other of [
      await publish(signer(ed25519, 2), { at: 0 }),
      await publish(signer(solanaOffchain), { at: 0 }),
    ]) {
      await expect(
        verifySignature(
          rewriteSignature(signature, { signedIdentity: Reference.fromBlob(other.object) }),
          byLink(other),
        ),
      ).rejects.toThrow(/does not verify/);
    }
  });

  it("is refused when it names another object", async () => {
    const signature = await sign(hello, signer(eip191));
    await expect(
      verifySignature(rewriteSignature(signature, { object: Reference.fromBlob(goodbye) }), identityOf(signature)),
    ).rejects.toThrow();
  });

  it("is refused when its object does not link to the signed identity it is given", async () => {
    const root = signer(ed25519);
    const signature = await sign(hello, root);
    const other = await publish(root, { at: 1 });
    const object = encodeObject(signatureSchema, {
      ...signature.object.data,
      signedIdentity: Reference.fromBlob(other.object),
    });
    expect(() => new Signature(object, signature.signedIdentity)).toThrow(/does not link to/);
  });

  it("reads as its closure its object, its schema, and the closures of its signed identity and of what it signs", async () => {
    const signature = await sign(hello, signer(ed25519));
    expect(new Set(sortedLinksOf(await readClosureBlobs(signature.object)))).toEqual(
      new Set([
        signature.link,
        signatureSchema.link,
        ...sortedLinksOf(await readClosureBlobs(signature.signedIdentity.object)),
        ...sortedLinksOf(await readClosureBlobs(hello)),
      ]),
    );
  });

  it("verified of an object that came with blobs that read nothing themselves reads its closure of that object", async () => {
    const signature = await sign(hello, signer(ed25519));
    const blobs = (await readClosureBlobs(signature.object)).map(({ bytes }) => decodeBlob(bytes));
    const verified = await verifySignature(signature.object, new ExtendedScope(noBlobs, blobs));
    expect(sortedLinksOf(await readClosureBlobs(verified.object))).toEqual(sortedLinksOf(blobs));
  });

  it("is verified with its signed identity read of the scope its object is given with", async () => {
    const signature = await sign(hello, signer(ed25519));
    const scope = new ExtendedScope(noBlobs, await readClosureBlobs(signature.signedIdentity.object));
    expect(await signatures.read(new TaggedObject(decodeBlob(signature.object.bytes), scope))).toEqual(signature);
  });

  it("over a note reads back from its object and the closure of its signed identity, with no blob of the note", async () => {
    const signature = await sign(hello, signer(eip191));
    const blobs = [signature.object, ...(await readClosureBlobs(signature.signedIdentity.object))] as const;
    expect(await signatures.read(objectReading(...blobs))).toEqual(signature);
  });

  it("is refused without the blobs of its identity", async () => {
    const signature = await sign(hello, signer(ed25519));
    await expect(verifySignature(signature.object)).rejects.toThrow(/no blob is given/);
  });

  it.each<[string, (fields: SignatureData) => ValueMap]>([
    ["its signature in hex, which is a string", (f) => ({ ...f, signature: bytesToHex(f.signature) })],
    ["its object named by the bytes of its hash, which are no link", (f) => ({ ...f, object: digestOf(hello.link) })],
    ["its object's link as a bare string", (f) => ({ ...f, object: hello.link })],
    ["a field besides signedIdentity, object and signature", (f) => ({ ...f, role: "buyer" })],
    ["no signature", ({ signature: _, ...f }) => f],
    ["its object named by a map that holds its link", (f) => ({ ...f, object: { link: hello.link } })],
    [
      "an identity written in place of the link to its signed identity",
      (f) => ({ ...f, signedIdentity: identities.encode(signer(ed25519).publicKey, { at: 0 }).object.data }),
    ],
    [
      "its identity in place of its signed identity",
      (f) => ({
        ...f,
        signedIdentity: Reference.fromBlob(identities.encode(signer(ed25519).publicKey, { at: 0 }).object),
      }),
    ],
  ])("is refused with %s", async (_, change) => {
    const signature = await sign(hello, signer(ed25519));
    await expect(
      verifySignature(encodeSignature(change(signature.object.data)), identityOf(signature)),
    ).rejects.toThrow();
  });

  it.each<[string, (signature: Signature) => Blob]>([
    [
      "written to another schema",
      (signature) => new DecodedObject(objectFormat.encode(new ObjectValue(note.link, signature.object.data))),
    ],
  ])("is refused as an object %s", async (_, change) => {
    const signature = await sign(hello, signer(ed25519));
    await expect(verifySignature(change(signature), identityOf(signature))).rejects.toThrow();
  });

  it("is not verified of an object written to another schema of the same fields, which the compiler checks", () => {
    const otherSchema = schema("Another", { signedIdentity: link(), object: link(), signature: bytes() });
    expectTypeOf<DataObject<typeof otherSchema>>().not.toExtend<Parameters<typeof signatures.verify>[0]>();
  });

  it("is refused with a byte after it", async () => {
    const signature = await sign(hello, signer(ed25519));
    await expect(
      verifySignature(new PlainBlob(Uint8Array.of(...signature.object.bytes, 0)), identityOf(signature)),
    ).rejects.toThrow();
  });

  it("reads as an object written to the signature schema, which does not verify it", async () => {
    for (const scheme of schemes) {
      const signature = await sign(hello, signer(scheme));
      expect(new DataObject(signature.object, signatureSchema).link).toBe(signature.link);
    }
    const signature = await sign(hello, signer(ed25519));
    const unverified = rewriteSignature(signature, { object: Reference.fromBlob(goodbye) });
    expect(new DataObject(new TaggedObject(unverified, noBlobs), signatureSchema).data).toMatchObject({
      object: Reference.fromBlob(goodbye),
    });
    await expect(verifySignature(unverified, identityOf(signature))).rejects.toThrow(/does not verify/);
  });
});

describe("a signature by an agent", () => {
  it("reads back with the second agent as its key, and stores that key's link before the signature of its scheme", async () => {
    const signedIdentity = await publish(signer(ed25519), { agents: [key(ed25519, 2), key(ed25519, 3)], at: 0 });
    const signature = await signatures.sign(hello, signer(ed25519, 3), signedIdentity);
    const read = await verifySignature(signature.object, identityOf(signature));
    expect(read.signedIdentity).toEqual(signedIdentity);
    expect(read.key).toEqual(signedIdentity.identity.agents[1]);
    expect(read.object.data.signature).toEqual(
      encodeSignatureBytes(
        key(ed25519, 3),
        await signer(ed25519, 3).sign(SigningText.fromObject(hello.link, signedIdentity.link)),
      ),
    );
  });

  it("reads back with the key it names, though its identity lists the same bytes in a scheme that verifies alike", async () => {
    const elsewhere = curveScheme("ed25519-elsewhere", ed25519Curve, ed25519.message);
    const kit = loadIdentity([ed25519, elsewhere]);
    const identity = kit.identities.encode(key(ed25519), { agents: [key(ed25519, 2), key(elsewhere, 2)], at: 0 });
    const signedIdentity = await kit.signedIdentities.sign(identity, signer(ed25519));
    for (const by of [signer(ed25519, 2), signer(elsewhere, 2)]) {
      const signature = await kit.signatures.sign(hello, by, signedIdentity);
      const read = await kit.signatures.read(await readFromClosureOf(signature.object));
      expect(isSameKey(read.key, by.publicKey)).toBe(true);
    }
  });

  it("in another scheme than its root is read in the agent's scheme", async () => {
    const signedIdentity = await publish(signer(eip191), { agents: [key(ed25519, 2)], at: 0 });
    const signature = await signatures.sign(hello, signer(ed25519, 2), signedIdentity);
    const read = await verifySignature(signature.object, identityOf(signature));
    expect(isSameKey(read.key, key(ed25519, 2))).toBe(true);
  });

  it.each<[string, (text: SigningText) => Promise<Uint8Array>]>([
    [
      "a key that it names and its identity does not list",
      async (text) => encodeSignatureBytes(key(ed25519, 4), await signer(ed25519, 4).sign(text)),
    ],
    [
      "its agent, naming the same bytes in another scheme",
      async (text) => encodeSignatureBytes(key(solanaOffchain, 3), await signer(ed25519, 3).sign(text)),
    ],
    [
      "its agent, naming another agent",
      async (text) => encodeSignatureBytes(key(ed25519, 2), await signer(ed25519, 3).sign(text)),
    ],
    ["its agent, naming no key", (text) => signer(ed25519, 3).sign(text)],
    ["no bytes", async () => new Uint8Array()],
  ])("is refused with the signature of %s", async (_, signatureBy) => {
    const signedIdentity = await publish(signer(ed25519), { agents: [key(ed25519, 2), key(ed25519, 3)], at: 0 });
    const signature = await signatures.sign(hello, signer(ed25519, 3), signedIdentity);
    const blob = rewriteSignature(signature, {
      signature: await signatureBy(SigningText.fromObject(hello.link, signedIdentity.link)),
    });
    await expect(verifySignature(blob, identityOf(signature))).rejects.toThrow(/does not verify/);
  });

  it("made for one identity does not verify for another that lists the same agent", async () => {
    const agent = signer(ed25519, 3);
    const signedIdentity = await publish(signer(ed25519), { agents: [agent.publicKey], at: 0 });
    const signature = await signatures.sign(hello, agent, signedIdentity);
    const other = await publish(signer(ed25519, 2), { agents: [agent.publicKey], at: 0 });
    await expect(
      verifySignature(rewriteSignature(signature, { signedIdentity: Reference.fromBlob(other.object) }), byLink(other)),
    ).rejects.toThrow(/does not verify/);
  });
});

describe("a signature by a root", () => {
  const [wallet, laptop] = [signer(eip191), signer(ed25519, 2)];

  it("reads back with the root as its key, though its identity lists agents", async () => {
    const signedIdentity = await publish(wallet, { agents: [laptop.publicKey], at: 0 });
    const signature = await signatures.sign(hello, wallet, signedIdentity);
    const read = await verifySignature(signature.object, identityOf(signature));
    expect(read.key).toEqual(signedIdentity.identity.root);
  });
});

describe("what a signature signs", () => {
  it("is the signed identity it names, not only its root and its agent", async () => {
    const [root, agent] = [signer(ed25519), signer(ed25519, 3)];
    const signedIdentity = await publish(root, { agents: [agent.publicKey, key(ed25519, 2)], at: 0 });
    const other = await publish(root, { agents: [agent.publicKey], at: 0 });
    const signature = await signatures.sign(hello, agent, signedIdentity);
    expect((await verifySignature(signature.object, identityOf(signature))).link).toBe(signature.link);
    await expect(
      verifySignature(rewriteSignature(signature, { signedIdentity: Reference.fromBlob(other.object) }), byLink(other)),
    ).rejects.toThrow(/does not verify/);
  });

  it("is not the object alone, as a root signs an identity", async () => {
    const by = signer(ed25519);
    const signature = await sign(hello, by);
    const bare = encodeSignatureBytes(by.publicKey, await by.sign(SigningText.fromIdentity(hello.link)));
    await expect(
      verifySignature(rewriteSignature(signature, { signature: bare }), identityOf(signature)),
    ).rejects.toThrow(/does not verify/);
  });

  it("is not met by the root's signature over its identity", async () => {
    const signedIdentity = await publish(signer(ed25519), { at: 0 });
    const signature = await signatures.sign(hello, signer(ed25519), signedIdentity);
    const recast = rewriteSignature(signature, {
      object: Reference.fromBlob(signedIdentity.identity.object),
      signature: encodeSignatureBytes(signedIdentity.identity.root, signedIdentity.signature),
    });
    await expect(verifySignature(recast, byLink(signedIdentity))).rejects.toThrow(/does not verify/);
  });
});

describe("the implementation of the signature schema", () => {
  const read = async (blob: Blob, blobs: Scope | Promise<Scope> = noBlobs) =>
    signatures.implementation.read(new DataObject(new TaggedObject(blob, await blobs), signatureSchema));

  it("reads a signature as verifying it does", async () => {
    const signature = await sign(hello, signer(ed25519));
    const blobs = identityOf(signature);
    expect(await read(signature.object, blobs)).toEqual(await verifySignature(signature.object, blobs));
  });

  it("reads a signature by an agent of the identity version it carries, though the scope gives a later one that does not list it", async () => {
    const [wallet, laptop] = [signer(eip191), signer(ed25519, 2)];
    const first = await publish(wallet, { agents: [laptop.publicKey], at: 1_000 });
    const later = await publish(wallet, { prior: first, at: 2_000 });
    const signature = await signatures.sign(hello, laptop, first);
    expect((await read(signature.object, byLink(first, later))).link).toBe(signature.link);
  });

  it("refuses a signature that does not verify", async () => {
    const signature = await sign(hello, signer(ed25519));
    const unverified = rewriteSignature(signature, { object: Reference.fromBlob(goodbye) });
    await expect(read(unverified, identityOf(signature))).rejects.toThrow(/does not verify/);
  });

  it("refuses a signature without the blob of its signed identity, by an error that has its link", async () => {
    const signature = await sign(hello, signer(ed25519));
    const error = await read(signature.object).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(AbsentBlob);
    expect(error).toHaveProperty("link", signature.signedIdentity.link);
  });
});

describe("a signer", () => {
  const root = signer(ed25519);
  const agent = signer(ed25519, 2);

  it("signs by an identity version that lists its key as the root or an agent, and by no other", async () => {
    const signedIdentity = await publish(root, { agents: [agent.publicKey], at: 0 });
    const signatureBy = (by: Signer) => signatures.sign(hello, by, signedIdentity);
    expect((await signatureBy(root)).key).toBe(signedIdentity.identity.root);
    expect((await signatureBy(agent)).key).toBe(signedIdentity.identity.agents[0]);
    await expect(signatureBy(signer(ed25519, 3))).rejects.toThrow(/does not sign for/);
    await expect(signatureBy(signer(solanaOffchain))).rejects.toThrow(/does not sign for/);
  });

  it("gives no signature that does not verify for its key, though its identity lists the key that made it", async () => {
    const signedIdentity = await publish(root, { agents: [agent.publicKey], at: 0 });
    const wrong: Signer = { publicKey: agent.publicKey, sign: (text) => root.sign(text) };
    await expect(signatures.sign(hello, wrong, signedIdentity)).rejects.toThrow(/does not verify/);
  });

  it("is not asked to sign an object given as bytes with nothing that reads what it links to", async () => {
    const signedIdentity = await publish(root, { at: 0 });
    const sign = vi.fn((text: SigningText) => root.sign(text));
    await expect(
      signatures.sign(decodeBlob(hello.bytes), { publicKey: root.publicKey, sign }, signedIdentity),
    ).rejects.toThrow(`${hello.link} is an object, and is given as bytes`);
    expect(sign).not.toHaveBeenCalled();
  });

  it("signs by the identity versions that list its key, and by none before it was listed or after it was removed", async () => {
    const first = await publish(root, { at: 1_000 });
    const listing = await publish(root, { prior: first, agents: [agent.publicKey], at: 2_000 });
    const removal = await publish(root, { prior: listing, at: 3_000 });
    await expect(signatures.sign(hello, agent, first)).rejects.toThrow(
      `the signer's key does not sign for ${first.identity.link}`,
    );
    const signature = await signatures.sign(hello, agent, listing);
    expect(isSameKey(signature.key, agent.publicKey)).toBe(true);
    expect(signature.signedIdentity.link).toBe(listing.link);
    await expect(signatures.sign(hello, agent, removal)).rejects.toThrow(/does not sign for/);
  });
});

test("a signature's bytes do not read as an object of another schema, nor an object's as a signature", async () => {
  const signature = await sign(hello, signer(ed25519));
  expect(() => new DataObject(signature.object, note)).toThrow();
  expect(() => new DataObject(hello, signatures.schema)).toThrow();
  expect(() => new DataObject(note, signatures.schema)).toThrow();
});
