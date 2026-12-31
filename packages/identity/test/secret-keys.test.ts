import {
  Closure,
  DecodedObject,
  emptyScope,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
  schemaRoot,
  TaggedObject,
  type ValueMap,
} from "@estoc/object";
import { secretSchema } from "@estoc/schema";
import { p256 } from "@noble/curves/nist.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import {
  type CurveScheme,
  curveScheme,
  ed25519,
  ed25519Curve,
  eip191,
  identityKit,
  isSameKey,
  loadIdentity,
  type Scheme,
  SigningText,
  SoftwareSigner,
  verify,
} from "../src/index.ts";
import { SecretKey } from "../src/secret-key.ts";
import { objectReading, readClosureBlobs, readFromClosureOf, schemes, sortedLinksOf } from "./fixtures.ts";

const { keys, secretKeys } = identityKit;
const secret = new Uint8Array(32).fill(1);
const text = new SigningText(linkOf(new Uint8Array(32).fill(7)));
const encodeBlob = (schema: Link<unknown>, data: ValueMap) =>
  new DecodedObject(objectFormat.encode(new ObjectValue(schema, data)));
const heldSecret = encodeObject(secretSchema, { bytes: secret });
const secretBlobs = [heldSecret, secretSchema, schemaRoot];

const otherSecret = new Uint8Array(32).fill(2);
const keyOf = (secretKey: Uint8Array) => keys.encode(SoftwareSigner.fromSecretKey(ed25519, secretKey).publicKey);
const secretOf = (secretKey: Uint8Array) => encodeObject(secretSchema, { bytes: secretKey });
const unpairedObject = encodeObject(secretKeys.schema, {
  key: keyOf(secret).object,
  secret: secretOf(otherSecret),
});

const plain: Scheme = { name: "plain", publicKeyLength: 32, verify: () => false };
const verifyingP256: Scheme & { readonly curve: typeof p256 } = {
  name: "p256-der",
  publicKeyLength: 33,
  curve: p256,
  verify(signature, text, publicKey) {
    return this.curve.verify(signature, utf8ToBytes(text), publicKey, { format: "der", lowS: true });
  },
};
const handwrittenScheme = {
  name: "ed25519-by-hand",
  publicKeyLength: 32,
  curve: ed25519Curve,
  message: ed25519.message,
  verify: ed25519.verify,
};

describe("a Secret Key", () => {
  it.each(schemes)("in $name reads back from its closure with a signer its key verifies", async (scheme) => {
    const secretKey = secretKeys.encode(scheme, secret);
    const read = await secretKeys.read(await readFromClosureOf(secretKey.object));
    expect(read.object.data).toEqual({
      key: new LinkValue(secretKey.key.link),
      secret: new LinkValue(heldSecret.link),
    });
    expect(read.key.link).toBe(keys.encode(SoftwareSigner.fromSecretKey(scheme, secret).publicKey).link);
    expect(isSameKey(read.signer.publicKey, read.key)).toBe(true);
    expect(verify(read.key, text, await read.signer.sign(text))).toBe(true);
  });

  it("reads its key and its Secret of the scope its object is given with", async () => {
    const secretKey = secretKeys.encode(ed25519, secret);
    const scope = await emptyScope.readExtended(await readClosureBlobs(secretKey.object));
    const read = await secretKeys.read(new TaggedObject(new DecodedObject(secretKey.object.bytes), scope));
    expect(read.key.link).toBe(secretKey.key.link);
    expect(verify(read.key, text, await read.signer.sign(text))).toBe(true);
  });

  it.each(schemes)(
    "in $name reads as its closure its object, its schema and the closures of its key and its Secret",
    async (scheme) => {
      const secretKey = secretKeys.encode(scheme, secret);
      const closure = await Closure.readFrom(secretKey.object);
      expect(new Set(closure.blobs.keys())).toEqual(
        new Set(
          sortedLinksOf([
            secretKey.object,
            secretKeys.schema,
            ...secretBlobs,
            ...(await readClosureBlobs(secretKey.key.object)),
          ]),
        ),
      );
      expect(await closure.get(heldSecret.link)).toMatchObject({ bytes: heldSecret.bytes });
    },
  );

  it.each(schemes)("generated in $name is that of the secret key the curve of the scheme draws", (scheme) => {
    const drawingScheme = curveScheme(
      scheme.name,
      { ...scheme.curve, randomSecretKey: () => secret.slice() },
      scheme.message,
    );
    const kit = loadIdentity([drawingScheme]);
    expect(kit.secretKeys.generate(drawingScheme).link).toBe(kit.secretKeys.encode(drawingScheme, secret).link);
  });

  it("is refused when its secret is not that of its key", async () => {
    const other = keyOf(otherSecret);
    const blob = encodeBlob(secretKeys.schema.link, {
      key: new LinkValue(other.link),
      secret: new LinkValue(heldSecret.link),
    });
    await expect(
      secretKeys.read(
        await objectReading(
          blob,
          secretKeys.schema,
          schemaRoot,
          ...secretBlobs,
          ...(await readClosureBlobs(other.object)),
        ),
      ),
    ).rejects.toThrow(/is not that of/);
  });

  it("is refused when its object does not link to the key it is given", () => {
    expect(() => new SecretKey(unpairedObject, keyOf(otherSecret), secretOf(otherSecret))).toThrow();
  });

  it("is refused when its object does not link to the secret it is given", () => {
    expect(() => new SecretKey(unpairedObject, keyOf(secret), secretOf(secret))).toThrow();
  });

  it.each([plain, verifyingP256, handwrittenScheme])(
    "is refused when its key is in $name, which no curve signs in",
    async (scheme) => {
      const kit = loadIdentity([...schemes, scheme]);
      const key = kit.keys.encode({ scheme, bytes: new Uint8Array(scheme.publicKeyLength).fill(3) });
      const blob = encodeBlob(kit.secretKeys.schema.link, {
        key: new LinkValue(key.link),
        secret: new LinkValue(heldSecret.link),
      });
      await expect(
        kit.secretKeys.read(
          await objectReading(
            blob,
            kit.secretKeys.schema,
            schemaRoot,
            ...secretBlobs,
            ...(await readClosureBlobs(key.object)),
          ),
        ),
      ).rejects.toThrow(/not one a curve signs in/);
    },
  );

  it("is not written in a scheme written by hand with the members of one a curve signs in", () => {
    const kit = loadIdentity([handwrittenScheme]);
    // @ts-expect-error: an object written by hand has no private curve of a `CurveScheme`.
    expect(() => kit.secretKeys.encode(handwrittenScheme, secret)).toThrow(/not one a curve signs in/);
    // @ts-expect-error: an object written by hand has no private curve of a `CurveScheme`.
    expect(() => kit.secretKeys.generate(handwrittenScheme)).toThrow(/not one a curve signs in/);
  });

  it("is refused when its key is in a scheme the kit does not read, and not written in one", async () => {
    const kit = loadIdentity([ed25519]);
    const secretKey = secretKeys.encode(eip191, secret);
    await expect(kit.secretKeys.read(await readFromClosureOf(secretKey.object))).rejects.toThrow(
      /not a schema read here/,
    );
    expect(() => kit.secretKeys.encode(eip191, secret)).toThrow(/not one written here/);
  });
});

describe("the scheme Secret Keys give by a name", () => {
  it.each(schemes)("is $name for its name", (scheme) => {
    expect(secretKeys.schemeNamed(scheme.name)).toBe(scheme);
  });

  it.each([plain, verifyingP256])("is none for $name, which no curve signs in", (scheme) => {
    const kit = loadIdentity([...schemes, scheme]);
    expect(kit.keys.schemeNamed(scheme.name)).toBe(scheme);
    expect(kit.secretKeys.schemeNamed(scheme.name)).toBeUndefined();
  });

  it("is none for a scheme written by hand with the members of one a curve signs in", () => {
    // @ts-expect-error: an object written by hand has no private curve of a `CurveScheme`.
    const scheme: CurveScheme = handwrittenScheme;
    expect(loadIdentity([scheme]).secretKeys.schemeNamed(scheme.name)).toBeUndefined();
  });

  it("is none for a name no scheme has", () => {
    expect(secretKeys.schemeNamed("ed448")).toBeUndefined();
  });
});
