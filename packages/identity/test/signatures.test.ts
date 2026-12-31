import {
  type Blob,
  DataObject,
  DecodedObject,
  decodeBlob,
  digestOf,
  emptyScope,
  encodeObject,
  LinkValue,
  ObjectValue,
  objectFormat,
  Scope,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { bytes, link, schema, string } from "@estoc/schema";
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, expectTypeOf, it, test, vi } from "vitest";
import {
  type CurveScheme,
  ed25519,
  eip191,
  identityKit,
  type SignatureData,
  type SignedIdentity,
  type Signer,
  SigningText,
  SoftwareSigner,
  signatureSchema,
  solanaOffchain,
} from "../src/index.ts";
import { Signature } from "../src/signature.ts";
import { publish, readClosureBlobs, schemes, sortedLinksOf } from "./fixtures.ts";

const { identities, signatures } = identityKit;
const verifySignature = async (blob: DecodedObject, scope: Scope | Promise<Scope>) =>
  signatures.verify(new DataObject(new TaggedObject(blob, await scope), signatureSchema));

const signer = (scheme: CurveScheme, fill = 1) => SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));
const encodeSignature = (data: ValueMap) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(signatureSchema.link, data)));
const rewriteSignature = (signature: Signature, change: ValueMap) =>
  encodeSignature({ ...signature.object.data, ...change });
const sign = async (object: Blob, by: Signer) => signatures.sign(object, by, await publish(by, { at: 0 }));

const note = schema("Note", { text: string() });
const hello = encodeObject(note, { text: "hello" });
const goodbye = encodeObject(note, { text: "goodbye" });

const readBlobsOfIdentities = async (identities: readonly SignedIdentity[]) =>
  (await Promise.all(identities.map(({ object }) => readClosureBlobs(object)))).flat();
const readSignatureScope = async (...signedIdentities: SignedIdentity[]) =>
  emptyScope.readExtended([
    ...(await readBlobsOfIdentities(signedIdentities)),
    hello,
    goodbye,
    note,
    signatureSchema,
    schemaRoot,
  ]);

describe("a signature", () => {
  it.each(schemes)("by a $name key reads back with its identity and object", async (scheme) => {
    const by = signer(scheme);
    const signature = await sign(hello, by);
    const read = await verifySignature(signature.object, readSignatureScope(signature.signedIdentity));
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
      verifySignature(
        rewriteSignature(signature, { signature: changed }),
        readSignatureScope(signature.signedIdentity),
      ),
    ).rejects.toThrow();
  });

  it.each<[string, (text: SigningText) => Promise<Uint8Array>]>([
    ["the signature of another key", (text) => signer(ed25519, 2).sign(text)],
    ["no bytes", async () => new Uint8Array()],
  ])("is refused with %s in place of its root's signature", async (_, signatureOver) => {
    const signature = await sign(hello, signer(ed25519));
    const text = SigningText.fromObject(hello.link, signature.signedIdentity.link);
    const blob = rewriteSignature(signature, { signature: await signatureOver(text) });
    await expect(verifySignature(blob, readSignatureScope(signature.signedIdentity))).rejects.toThrow(
      /does not verify/,
    );
  });

  it("is refused when it names another identity, even one with the same root bytes in another scheme", async () => {
    const signature = await sign(hello, signer(ed25519));
    for (const other of [
      await publish(signer(ed25519, 2), { at: 0 }),
      await publish(signer(solanaOffchain), { at: 0 }),
    ]) {
      await expect(
        verifySignature(
          rewriteSignature(signature, { signedIdentity: new LinkValue(other.link) }),
          readSignatureScope(other),
        ),
      ).rejects.toThrow(/does not verify/);
    }
  });

  it("is refused when it names another object", async () => {
    const signature = await sign(hello, signer(eip191));
    await expect(
      verifySignature(
        rewriteSignature(signature, { object: new LinkValue(goodbye.link) }),
        readSignatureScope(signature.signedIdentity),
      ),
    ).rejects.toThrow();
  });

  it("is refused when its object does not link to the signed identity it is given", async () => {
    const root = signer(ed25519);
    const signature = await sign(hello, root);
    const other = await publish(root, { at: 1 });
    const object = encodeObject(signatureSchema, {
      signedIdentity: other.object,
      object: hello,
      signature: signature.signature,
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
    const verified = await verifySignature(signature.object, await emptyScope.readExtended(blobs));
    expect(sortedLinksOf(await readClosureBlobs(verified.object))).toEqual(sortedLinksOf(blobs));
  });

  it("is verified with its signed identity read of the scope its object is given with", async () => {
    const signature = await sign(hello, signer(ed25519));
    const scope = await readSignatureScope(signature.signedIdentity);
    expect(await signatures.read(new TaggedObject(new DecodedObject(signature.object.bytes), scope))).toEqual(
      signature,
    );
  });

  it("over a note reads back from its object and the closure of its signed identity, and asks for no blob of the note", async () => {
    const signature = await sign(hello, signer(eip191));
    const scope = await readSignatureScope(signature.signedIdentity);
    const scopeFailingAtNote = new Scope(async (link) => {
      if (link === hello.link) throw new Error("the note is read");
      return scope.get(link);
    });
    expect(await signatures.read(new TaggedObject(signature.object, scopeFailingAtNote))).toEqual(signature);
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
        signedIdentity: new LinkValue(identities.encode(signer(ed25519).publicKey, { at: 0 }).link),
      }),
    ],
  ])("is refused with %s", async (_, change) => {
    const signature = await sign(hello, signer(ed25519));
    await expect(
      verifySignature(encodeSignature(change(signature.object.data)), readSignatureScope(signature.signedIdentity)),
    ).rejects.toThrow();
  });

  it.each<[string, (signature: Signature) => DecodedObject]>([
    [
      "written to another schema",
      (signature) => new DecodedObject(objectFormat.encode(new ObjectValue(note.link, signature.object.data))),
    ],
  ])("is refused as an object %s", async (_, change) => {
    const signature = await sign(hello, signer(ed25519));
    await expect(verifySignature(change(signature), readSignatureScope(signature.signedIdentity))).rejects.toThrow();
  });

  it("is not verified of an object written to another schema of the same fields, which the compiler checks", () => {
    const otherSchema = schema("Another", { signedIdentity: link(), object: link(), signature: bytes() });
    expectTypeOf<DataObject<typeof otherSchema>>().not.toExtend<Parameters<typeof signatures.verify>[0]>();
  });

  it("reads as an object written to the signature schema, which does not verify it", async () => {
    for (const scheme of schemes) {
      const signature = await sign(hello, signer(scheme));
      expect(new DataObject(signature.object, signatureSchema).link).toBe(signature.link);
    }
    const signature = await sign(hello, signer(ed25519));
    const unverified = rewriteSignature(signature, { object: new LinkValue(goodbye.link) });
    expect(
      new DataObject(new TaggedObject(unverified, await readSignatureScope(signature.signedIdentity)), signatureSchema)
        .data,
    ).toMatchObject({
      object: new LinkValue(goodbye.link),
    });
    await expect(verifySignature(unverified, readSignatureScope(signature.signedIdentity))).rejects.toThrow(
      /does not verify/,
    );
  });
});

describe("what a signature signs", () => {
  it("is the signed identity it names, not only its root", async () => {
    const root = signer(ed25519);
    const signature = await sign(hello, root);
    const later = await publish(root, { prior: signature.signedIdentity, at: 1 });
    await expect(
      verifySignature(
        rewriteSignature(signature, { signedIdentity: new LinkValue(later.link) }),
        readSignatureScope(later),
      ),
    ).rejects.toThrow(/does not verify/);
  });

  it("is not the object alone, as a root signs an identity", async () => {
    const root = signer(ed25519);
    const signature = await sign(hello, root);
    const bare = await root.sign(SigningText.fromIdentity(hello.link));
    await expect(
      verifySignature(rewriteSignature(signature, { signature: bare }), readSignatureScope(signature.signedIdentity)),
    ).rejects.toThrow(/does not verify/);
  });

  it("is not met by the root's signature over its identity", async () => {
    const { signedIdentity, object } = await sign(hello, signer(ed25519));
    const recast = encodeSignature({
      ...object.data,
      object: new LinkValue(signedIdentity.identity.link),
      signature: signedIdentity.signature,
    });
    await expect(verifySignature(recast, readSignatureScope(signedIdentity))).rejects.toThrow(/does not verify/);
  });
});

describe("the implementation of the signature schema", () => {
  const read = async (blob: DecodedObject, scope: Scope | Promise<Scope>) =>
    signatures.implementation.read(new DataObject(new TaggedObject(blob, await scope), signatureSchema));

  it("reads a signature as verifying it does", async () => {
    const signature = await sign(hello, signer(ed25519));
    const blobs = readSignatureScope(signature.signedIdentity);
    expect(await read(signature.object, blobs)).toEqual(await verifySignature(signature.object, blobs));
  });

  it("refuses a signature that does not verify", async () => {
    const signature = await sign(hello, signer(ed25519));
    const unverified = rewriteSignature(signature, { object: new LinkValue(goodbye.link) });
    await expect(read(unverified, readSignatureScope(signature.signedIdentity))).rejects.toThrow(/does not verify/);
  });
});

describe("a signer", () => {
  const root = signer(ed25519);

  it.each<[string, Signer]>([
    ["another key", signer(ed25519, 2)],
    ["the bytes of the root in another scheme", signer(solanaOffchain)],
  ])("is not asked to sign by an identity version where its key is %s", async (_, by) => {
    const signedIdentity = await publish(root, { at: 0 });
    const sign = vi.fn((text: SigningText) => by.sign(text));
    await expect(signatures.sign(hello, { publicKey: by.publicKey, sign }, signedIdentity)).rejects.toThrow(
      `the signer's key is not the root of ${signedIdentity.identity.link}`,
    );
    expect(sign).not.toHaveBeenCalled();
  });

  it("gives no signature that does not verify for its key", async () => {
    const wrong: Signer = { publicKey: root.publicKey, sign: (text) => signer(ed25519, 2).sign(text) };
    await expect(signatures.sign(hello, wrong, await publish(root, { at: 0 }))).rejects.toThrow(/does not verify/);
  });

  it("is not asked to sign an object given as bytes with nothing that reads what it links to", async () => {
    const signedIdentity = await publish(root, { at: 0 });
    const sign = vi.fn((text: SigningText) => root.sign(text));
    await expect(
      signatures.sign(decodeBlob(hello.bytes), { publicKey: root.publicKey, sign }, signedIdentity),
    ).rejects.toThrow(`${hello.link} is an object, and is given as bytes`);
    expect(sign).not.toHaveBeenCalled();
  });
});

test("a signature's bytes do not read as an object of another schema, nor an object's as a signature", async () => {
  const signature = await sign(hello, signer(ed25519));
  expect(() => new DataObject(signature.object, note)).toThrow();
  expect(() => new DataObject(hello, signatures.schema)).toThrow();
  expect(() => new DataObject(note, signatures.schema)).toThrow();
});
