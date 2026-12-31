import { encodeObject, LinkValue, schemaRoot } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { Identity } from "../src/identity.ts";
import {
  type CurveScheme,
  ed25519,
  identityKit,
  identitySchema,
  SoftwareSigner,
  solanaOffchain,
} from "../src/index.ts";
import { readClosureBlobs, readFromClosureOf, schemes, sortedLinksOf } from "./fixtures.ts";

const { identities, keys } = identityKit;
const key = (scheme: CurveScheme, fill = 1) =>
  SoftwareSigner.fromSecretKey(scheme, new Uint8Array(32).fill(fill)).publicKey;

describe("an identity", () => {
  it.each(schemes)("of a $name key reads back from its closure with that key", async (scheme) => {
    const identity = identities.encode(key(scheme));
    const read = await identities.read(await readFromClosureOf(identity.object));
    expect(read.link).toBe(identity.link);
    expect(read.key).toEqual(keys.encode(key(scheme)));
  });

  it("holds the link of its key and nothing else, so one key has one identity", () => {
    const identity = identities.encode(key(ed25519));
    expect(identity.object.data).toEqual({ key: new LinkValue(keys.encode(key(ed25519)).link) });
    expect(identities.encode(key(ed25519)).link).toBe(identity.link);
  });

  it("is written to one schema whichever scheme its key is in, and is another for the same bytes in another scheme", () => {
    const { bytes } = key(ed25519);
    const [plain, solana] = [ed25519, solanaOffchain].map((scheme) => identities.encode({ scheme, bytes }));
    expect(solana?.object.type).toBe(plain?.object.type);
    expect(solana?.link).not.toBe(plain?.link);
  });

  it("reads as its closure its object, its key's, and the closures of their schemas", async () => {
    const identity = identities.encode(key(ed25519));
    expect(sortedLinksOf(await readClosureBlobs(identity.object))).toEqual(
      [identity.link, identitySchema.link, schemaRoot.link, identity.key.link, identity.key.object.type].sort(),
    );
  });

  it("is refused when what it links to is not a key", async () => {
    const other = identities.encode(key(ed25519));
    await expect(identities.read(encodeObject(identitySchema, { key: other.object }))).rejects.toThrow(
      `${identitySchema.link} is not a schema read here`,
    );
  });

  it("is refused when it is written to another schema", async () => {
    const { object } = keys.encode(key(ed25519));
    await expect(identities.read(object)).rejects.toThrow(`the object is written to ${object.type}`);
  });

  it("is refused when its object does not link to the key it is given", () => {
    const other = keys.encode(key(ed25519, 2));
    expect(() => new Identity(identities.encode(key(ed25519)).object, other)).toThrow(
      `does not link to ${other.link} as its key`,
    );
  });
});
