import { DecodedObject, ExtendedScope, encodeObject, Reference, type Scope, TaggedObject } from "@estoc/object";
import { describe, expect, it } from "vitest";
import {
  type CurveScheme,
  ed25519,
  eip191,
  identityKit,
  isSameKey,
  loadIdentity,
  SoftwareSigner,
  walletKeySchema,
} from "../src/index.ts";
import { WalletKey } from "../src/wallet-key.ts";
import { readClosureBlobs, readFromClosureOf, schemes, sortedLinksOf } from "./fixtures.ts";

const noBlobs: Scope = { get: async () => undefined };

const { keys, secretKeys, walletKeys } = identityKit;
const key = (scheme: CurveScheme, fill = 1) =>
  SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill)).publicKey;

describe("a Wallet Key", () => {
  it.each(schemes)("in $name reads back from its closure with its key", async (scheme) => {
    const walletKey = walletKeys.encode(key(scheme));
    const read = await walletKeys.read(await readFromClosureOf(walletKey.object));
    expect(read.object.data).toEqual({ key: Reference.fromBlob(keys.encode(key(scheme)).object) });
    expect(read.key.link).toBe(walletKey.key.link);
    expect(isSameKey(read.key, key(scheme))).toBe(true);
  });

  it("reads its key of the scope its object is given with", async () => {
    const walletKey = walletKeys.encode(key(ed25519));
    const scope = new ExtendedScope(noBlobs, await readClosureBlobs(walletKey.object));
    const read = await walletKeys.read(new TaggedObject(new DecodedObject(walletKey.object.bytes), scope));
    expect(read.key.link).toBe(walletKey.key.link);
  });

  it.each(schemes)(
    "in $name reads as its closure its object, its schema and the closure of its key",
    async (scheme) => {
      const walletKey = walletKeys.encode(key(scheme));
      const keyLinks = sortedLinksOf(await readClosureBlobs(walletKey.key.object));
      expect(sortedLinksOf(await readClosureBlobs(walletKey.object))).toEqual(
        [walletKey.link, walletKeySchema.link, ...keyLinks].sort(),
      );
    },
  );

  it("is refused when its object does not link to the key it is given", () => {
    const object = encodeObject(walletKeySchema, { key: Reference.fromBlob(keys.encode(key(ed25519)).object) });
    expect(() => new WalletKey(object, keys.encode(key(ed25519, 2)))).toThrow(/does not link to .* as its key/);
  });

  it("is not read as a Secret Key", async () => {
    const walletKey = walletKeys.encode(key(ed25519));
    await expect(secretKeys.read(await readFromClosureOf(walletKey.object))).rejects.toThrow(/is written to/);
  });

  it("is refused when its key is in a scheme the kit does not read, and not written in one", async () => {
    const kit = loadIdentity([ed25519]);
    const walletKey = walletKeys.encode(key(eip191));
    await expect(kit.walletKeys.read(await readFromClosureOf(walletKey.object))).rejects.toThrow(
      /not a schema read here/,
    );
    expect(() => kit.walletKeys.encode(key(eip191))).toThrow(/not one written here/);
  });
});
