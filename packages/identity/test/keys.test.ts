import {
  Closure,
  DecodedObject,
  ObjectValue,
  objectFormat,
  type SchemaObject,
  schemaRoot,
  type ValueMap,
} from "@estoc/object";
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
import { objectReading, readFromClosureOf, schemes, sortedLinksOf } from "./fixtures.ts";

const { keys } = identityKit;
const readKey = async (blob: DecodedObject, schemaOfBlob: SchemaObject) =>
  keys.read(await objectReading(blob, schemaOfBlob, schemaRoot));

const secretKey = new Uint8Array(32).fill(1);
const publicKeyOf = (scheme: CurveScheme) => SoftwareSigner.fromSecretKey(scheme, secretKey).publicKey.bytes;
const ed25519Key = publicKeyOf(ed25519);
const eip191Key = publicKeyOf(eip191);
const schemaOf = (scheme: CurveScheme) =>
  keys.encode(SoftwareSigner.fromSecretKey(scheme, secretKey).publicKey).object.schema;
const encodeKeyBlob = (scheme: CurveScheme, data: ValueMap) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(schemaOf(scheme).link, data)));

describe("a key", () => {
  it.each(schemes)("in $name reads back from its object as the same key", async (scheme) => {
    const publicKey = SoftwareSigner.fromSecretKey(scheme, secretKey).publicKey;
    const key = keys.encode(publicKey);
    const read = await readKey(key.object, schemaOf(scheme));
    expect(isSameKey(read, publicKey)).toBe(true);
    expect(read.link).toBe(key.link);
  });

  it.each(schemes)(
    "in $name reads as its closure its object and the closure of its schema, and reads back from them",
    async (scheme) => {
      const key = keys.encode(SoftwareSigner.fromSecretKey(scheme, secretKey).publicKey);
      const closure = await Closure.readFrom(key.object);
      expect(sortedLinksOf(closure.blobs.values())).toEqual([key.link, key.object.type, schemaRoot.link].sort());
      expect(await keys.read(await readFromClosureOf(key.object))).toEqual(key);
    },
  );

  it("is written to the schema of its scheme, so the same bytes in two schemes are two objects", () => {
    const { bytes } = SoftwareSigner.fromSecretKey(ed25519, secretKey).publicKey;
    const plain = keys.encode({ scheme: ed25519, bytes });
    const solana = keys.encode({ scheme: solanaOffchain, bytes });
    expect(plain.object.data).toEqual(solana.object.data);
    expect(plain.object.type).not.toBe(solana.object.type);
    expect(plain.link).not.toBe(solana.link);
  });

  it("is not written with a public key of another length than its scheme's", () => {
    expect(() => keys.encode({ scheme: ed25519, bytes: new Uint8Array(33) })).toThrow(
      "a public key in ed25519 is 32 bytes, not 33",
    );
  });

  it("is not written in a scheme other than those the keys support, even a copy of one", () => {
    const { bytes } = SoftwareSigner.fromSecretKey(ed25519, secretKey).publicKey;
    expect(() => keys.encode({ scheme: { ...ed25519 }, bytes })).toThrow("the ed25519 scheme is not one written here");
  });

  it.each<[string, CurveScheme, ValueMap, RegExp]>([
    ["a public key of another scheme's length", ed25519, { publicKey: eip191Key }, /is 32 bytes, not 33/],
    ["a public key shorter than its scheme's", eip191, { publicKey: ed25519Key }, /is 33 bytes, not 32/],
    ["the public key in hex, which is a string", ed25519, { publicKey: bytesToHex(ed25519Key) }, /does not fit/],
    ["a field besides publicKey", ed25519, { publicKey: ed25519Key, role: "buyer" }, /does not fit/],
    ["the scheme written as a field", ed25519, { publicKey: ed25519Key, scheme: "ed25519" }, /does not fit/],
    ["no public key", ed25519, {}, /does not fit/],
  ])("is refused with %s", async (_, scheme, data, reason) => {
    await expect(readKey(encodeKeyBlob(scheme, data), schemaOf(scheme))).rejects.toThrow(reason);
  });

  it("is refused written to the schema of a scheme it does not support, though shaped the same", async () => {
    const lookalike = schema("ed25519ctx", { publicKey: bytes() });
    const lookalikeBlob = new DecodedObject(
      objectFormat.encode(new ObjectValue(lookalike.link, { publicKey: ed25519Key })),
    );
    await expect(readKey(lookalikeBlob, lookalike)).rejects.toThrow(`${lookalike.link} is not a schema read here`);
  });
});

describe("the schema of a scheme", () => {
  it.each(schemes)("of $name has the scheme's name as its title, and takes a public key alone", (scheme) => {
    const key = keys.encode(SoftwareSigner.fromSecretKey(scheme, secretKey).publicKey);
    expect(key.object.type).toBe(schema(scheme.name, { publicKey: bytes() }).link);
  });
});
