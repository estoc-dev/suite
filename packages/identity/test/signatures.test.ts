import {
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
  type Identity,
  identityKit,
  loadIdentity,
  type SignatureData,
  type Signer,
  type SigningText,
  SoftwareSigner,
  signatureSchema,
  solanaOffchain,
} from "../src/index.ts";
import { Signature } from "../src/signature.ts";
import { readClosureBlobs, schemes, sortedLinksOf } from "./fixtures.ts";

const { identities, signatures } = identityKit;
const verifySignature = async (blob: DecodedObject, scope: Scope | Promise<Scope>) =>
  signatures.verify(new DataObject(new TaggedObject(blob, await scope), signatureSchema));

const signer = (scheme: CurveScheme, fill = 1) => SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill));
const encodeSignature = (data: ValueMap) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(signatureSchema.link, data)));
const rewriteSignature = (signature: Signature, change: ValueMap) =>
  encodeSignature({ ...signature.object.data, ...change });

const note = schema("Note", { text: string() });
const hello = encodeObject(note, { text: "hello" });
const goodbye = encodeObject(note, { text: "goodbye" });

const readSignatureScope = async (identity: Identity) =>
  emptyScope.readExtended([
    ...(await readClosureBlobs(identity.object)),
    hello,
    goodbye,
    note,
    signatureSchema,
    schemaRoot,
  ]);

describe("a signature", () => {
  it.each(schemes)("by a $name key reads back with its identity and object", async (scheme) => {
    const author = signer(scheme);
    const signature = await signatures.sign(hello, author);
    const read = await verifySignature(signature.object, readSignatureScope(signature.identity));
    expect(read.identity).toEqual(identities.encode(author.publicKey));
    expect(read.signedObject).toBe(hello.link);
    expect(read.signature).toEqual(signature.signature);
    expect(read.link).toBe(signature.link);
  });

  it("is refused when its signature is changed", async () => {
    const signature = await signatures.sign(hello, signer(ed25519));
    const changedBytes = signature.signature.map((byte, at, bytes) => (at === bytes.length - 1 ? byte ^ 1 : byte));
    await expect(
      verifySignature(rewriteSignature(signature, { signature: changedBytes }), readSignatureScope(signature.identity)),
    ).rejects.toThrow(/does not verify/);
  });

  it("by an ed25519 key is refused when it names the identity of another, or that of the same bytes as a solana-offchain key", async () => {
    const signature = await signatures.sign(hello, signer(ed25519));
    for (const other of [signer(ed25519, 2), signer(solanaOffchain)].map(({ publicKey }) =>
      identities.encode(publicKey),
    )) {
      await expect(
        verifySignature(
          rewriteSignature(signature, { identity: new LinkValue(other.link) }),
          readSignatureScope(other),
        ),
      ).rejects.toThrow(/does not verify/);
    }
  });

  it("is refused when it names another object", async () => {
    const signature = await signatures.sign(hello, signer(eip191));
    await expect(
      verifySignature(
        rewriteSignature(signature, { object: new LinkValue(goodbye.link) }),
        readSignatureScope(signature.identity),
      ),
    ).rejects.toThrow(/does not verify/);
  });

  it("is refused when its object does not link to the identity it is given", async () => {
    const signature = await signatures.sign(hello, signer(ed25519));
    const other = identities.encode(signer(ed25519, 2).publicKey);
    expect(() => new Signature(signature.object, other)).toThrow(`does not link to ${other.link} as its identity`);
  });

  it("reads as its closure its object, its schema, and the closures of its identity and of what it signs", async () => {
    const signature = await signatures.sign(hello, signer(ed25519));
    expect(new Set(sortedLinksOf(await readClosureBlobs(signature.object)))).toEqual(
      new Set([
        signature.link,
        signatureSchema.link,
        ...sortedLinksOf(await readClosureBlobs(signature.identity.object)),
        ...sortedLinksOf(await readClosureBlobs(hello)),
      ]),
    );
  });

  it("verified of an object that came with blobs that read nothing themselves reads its closure of that object", async () => {
    const signature = await signatures.sign(hello, signer(ed25519));
    const blobs = (await readClosureBlobs(signature.object)).map(({ bytes }) => decodeBlob(bytes));
    const verifiedSignature = await verifySignature(signature.object, await emptyScope.readExtended(blobs));
    expect(sortedLinksOf(await readClosureBlobs(verifiedSignature.object))).toEqual(sortedLinksOf(blobs));
  });

  it("is verified with its identity read of the scope its object is given with", async () => {
    const signature = await signatures.sign(hello, signer(ed25519));
    const scope = await readSignatureScope(signature.identity);
    expect(await signatures.read(new TaggedObject(new DecodedObject(signature.object.bytes), scope))).toEqual(
      signature,
    );
  });

  it("over a note reads back from its object and the closure of its identity, and asks for no blob of the note", async () => {
    const signature = await signatures.sign(hello, signer(eip191));
    const scope = await readSignatureScope(signature.identity);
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
    ["a field besides identity, object and signature", (f) => ({ ...f, role: "buyer" })],
    ["no signature", ({ signature: _, ...f }) => f],
    ["its object named by a map that holds its link", (f) => ({ ...f, object: { link: hello.link } })],
    [
      "an identity written in place of the link to it",
      (f) => ({ ...f, identity: identities.encode(signer(ed25519).publicKey).object.data }),
    ],
  ])("is refused with %s", async (_, change) => {
    const signature = await signatures.sign(hello, signer(ed25519));
    await expect(
      verifySignature(encodeSignature(change(signature.object.data)), readSignatureScope(signature.identity)),
    ).rejects.toThrow(/does not fit/);
  });

  it("is refused when it links to a key in place of its identity", async () => {
    const signature = await signatures.sign(hello, signer(ed25519));
    const { key } = signature.identity;
    await expect(
      verifySignature(
        rewriteSignature(signature, { identity: new LinkValue(key.link) }),
        readSignatureScope(signature.identity),
      ),
    ).rejects.toThrow(`the object is written to ${key.object.type}`);
  });

  it("is refused as an object written to another schema", async () => {
    const signature = await signatures.sign(hello, signer(ed25519));
    const blob = new DecodedObject(objectFormat.encode(new ObjectValue(note.link, signature.object.data)));
    await expect(verifySignature(blob, readSignatureScope(signature.identity))).rejects.toThrow();
  });

  it("is not verified of an object written to another schema of the same fields, which the compiler checks", () => {
    const otherSchema = schema("Another", { identity: link(), object: link(), signature: bytes() });
    expectTypeOf<DataObject<typeof otherSchema>>().not.toExtend<Parameters<typeof signatures.verify>[0]>();
  });

  it("reads as an object written to the signature schema, which does not verify it", async () => {
    const signature = await signatures.sign(hello, signer(ed25519));
    const unverifiedSignature = rewriteSignature(signature, { object: new LinkValue(goodbye.link) });
    const scope = await readSignatureScope(signature.identity);
    expect(new DataObject(new TaggedObject(unverifiedSignature, scope), signatureSchema).data).toMatchObject({
      object: new LinkValue(goodbye.link),
    });
    await expect(verifySignature(unverifiedSignature, scope)).rejects.toThrow(/does not verify/);
  });
});

describe("the implementation of the signature schema", () => {
  const read = async (blob: DecodedObject, scope: Scope | Promise<Scope>) =>
    signatures.implementation.read(new DataObject(new TaggedObject(blob, await scope), signatureSchema));

  it("reads a signature as verifying it does", async () => {
    const signature = await signatures.sign(hello, signer(ed25519));
    const scope = readSignatureScope(signature.identity);
    expect(await read(signature.object, scope)).toEqual(await verifySignature(signature.object, scope));
  });

  it("refuses a signature that does not verify", async () => {
    const signature = await signatures.sign(hello, signer(ed25519));
    const unverifiedSignature = rewriteSignature(signature, { object: new LinkValue(goodbye.link) });
    await expect(read(unverifiedSignature, readSignatureScope(signature.identity))).rejects.toThrow(/does not verify/);
  });
});

describe("a signer", () => {
  const author = signer(ed25519);

  it("gives no signature that does not verify for its key", async () => {
    const wrong: Signer = { publicKey: signer(ed25519, 2).publicKey, sign: (text) => author.sign(text) };
    await expect(signatures.sign(hello, wrong)).rejects.toThrow(/does not verify/);
  });

  it("is not asked to sign an object given as bytes with nothing that reads what it links to", async () => {
    const sign = vi.fn((text: SigningText) => author.sign(text));
    await expect(signatures.sign(decodeBlob(hello.bytes), { publicKey: author.publicKey, sign })).rejects.toThrow(
      `${hello.link} is an object, and is given as bytes`,
    );
    expect(sign).not.toHaveBeenCalled();
  });

  it("is not asked to sign where its key is in a scheme that is not written here", async () => {
    const sign = vi.fn((text: SigningText) => author.sign(text));
    const { signatures: eip191Signatures } = loadIdentity([eip191]);
    await expect(eip191Signatures.sign(hello, { publicKey: author.publicKey, sign })).rejects.toThrow(
      "the ed25519 scheme is not one written here",
    );
    expect(sign).not.toHaveBeenCalled();
  });
});

test("a signature's bytes do not read as an object of another schema, nor an object's as a signature", async () => {
  const signature = await signatures.sign(hello, signer(ed25519));
  expect(() => new DataObject(signature.object, note)).toThrow();
  expect(() => new DataObject(hello, signatures.schema)).toThrow();
  expect(() => new DataObject(note, signatures.schema)).toThrow();
});
