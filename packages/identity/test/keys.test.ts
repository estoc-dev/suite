import { Blob, DataObject, ObjectValue, objectFormat, schemaRoot, TaggedObject, type ValueMap } from "@estoc/object";
import { bytes, schema } from "@estoc/schema";
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import {
  type CurveScheme,
  ed25519,
  eip191,
  identityKit,
  isSameKey,
  SoftwareSigner,
  solanaOffchain,
} from "../src/index.ts";
import { blobOf, byLink, dataOf, descriptorOf, schemes } from "./fixtures.ts";

const { keys } = identityKit;
const readKey = (blob: Blob) => keys.read(blob.link, new Map([[blob.link, blob]]));

const secretKey = new Uint8Array(32).fill(1);
const publicKeyOf = (scheme: CurveScheme) => SoftwareSigner.fromSecretKey(scheme, secretKey).publicKey.bytes;
const ed25519Key = publicKeyOf(ed25519);
const eip191Key = publicKeyOf(eip191);
const encodeKeyBlob = (scheme: CurveScheme, data: ValueMap) =>
  new Blob(
    objectFormat.encode(
      new ObjectValue(descriptorOf(keys.encode(SoftwareSigner.fromSecretKey(scheme, secretKey).publicKey)), data),
    ),
  );

describe("a key", () => {
  it.each(schemes)("in $name reads back from its object as the same key", async (scheme) => {
    const key = SoftwareSigner.fromSecretKey(scheme, secretKey).publicKey;
    const object = keys.encode(key);
    const read = await readKey(blobOf(object));
    expect(isSameKey(read, key)).toBe(true);
    expect(read.link).toBe(object.link);
  });

  it.each(schemes)(
    "in $name carries as its blobs its object and the closure of its schema, and reads back from them",
    async (scheme) => {
      const key = keys.encode(SoftwareSigner.fromSecretKey(scheme, secretKey).publicKey);
      expect(key.blobs.map((blob) => blob.link)).toEqual([key.link, descriptorOf(key), schemaRoot.link]);
      expect(await keys.read(key.link, byLink(key.blobs))).toEqual(key);
    },
  );

  it("is written to the schema of its scheme, so one public key in two schemes is two objects", () => {
    const { bytes: publicKey } = SoftwareSigner.fromSecretKey(ed25519, secretKey).publicKey;
    const plain = keys.encode({ scheme: ed25519, bytes: publicKey });
    const solana = keys.encode({ scheme: solanaOffchain, bytes: publicKey });
    expect(dataOf(plain)).toEqual(dataOf(solana));
    expect(descriptorOf(plain)).not.toBe(descriptorOf(solana));
    expect(plain.link).not.toBe(solana.link);
  });

  it("is not written with a public key of another length than its scheme's", () => {
    expect(() => keys.encode({ scheme: ed25519, bytes: new Uint8Array(33) })).toThrow(
      "a public key in ed25519 is 32 bytes, not 33",
    );
  });

  it("is not written in a scheme other than those the keys support, even a copy of one", () => {
    const { bytes: publicKey } = SoftwareSigner.fromSecretKey(ed25519, secretKey).publicKey;
    expect(() => keys.encode({ scheme: { ...ed25519 }, bytes: publicKey })).toThrow(
      "the ed25519 scheme is not one written here",
    );
  });

  it.each<[string, CurveScheme, ValueMap, RegExp]>([
    ["a public key of another scheme's length", ed25519, { publicKey: eip191Key }, /is 32 bytes, not 33/],
    ["a public key shorter than its scheme's", eip191, { publicKey: ed25519Key }, /is 33 bytes, not 32/],
    ["the public key in hex, which is a string", ed25519, { publicKey: bytesToHex(ed25519Key) }, /does not fit/],
    ["a field besides publicKey", ed25519, { publicKey: ed25519Key, role: "buyer" }, /does not fit/],
    ["the scheme written as a field", ed25519, { publicKey: ed25519Key, scheme: "ed25519" }, /does not fit/],
    ["no public key", ed25519, {}, /does not fit/],
  ])("is refused with %s", async (_, scheme, data, reason) => {
    await expect(readKey(encodeKeyBlob(scheme, data))).rejects.toThrow(reason);
  });

  it("is refused written to the schema of a scheme it does not support, though shaped the same", async () => {
    const lookalike = schema("ed25519ctx", { publicKey: bytes() });
    const lookalikeBlob = new Blob(objectFormat.encode(new ObjectValue(lookalike.link, { publicKey: ed25519Key })));
    await expect(readKey(lookalikeBlob)).rejects.toThrow(`${lookalike.link} is not a schema read here`);
    expect(() => keys.verify(new DataObject(new TaggedObject(lookalikeBlob), lookalike))).toThrow(
      `${lookalike.link} is not a schema read here`,
    );
  });

  it("is refused when the reader gives another blob for its link", async () => {
    const object = keys.encode(SoftwareSigner.fromSecretKey(ed25519, secretKey).publicKey);
    const other = keys.encode(SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2)).publicKey);
    await expect(keys.read(object.link, new Map([[object.link, blobOf(other)]]))).rejects.toThrow(/another blob/);
  });
});

describe("the schema of a scheme", () => {
  it.each(schemes)("of $name has the scheme's name as its title, and takes a public key alone", (scheme) => {
    const key = keys.encode(SoftwareSigner.fromSecretKey(scheme, secretKey).publicKey);
    expect(descriptorOf(key)).toBe(schema(scheme.name, { publicKey: bytes() }).link);
  });
});
