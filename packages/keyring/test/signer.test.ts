import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CurveScheme,
  ed25519,
  eip191,
  identityKit,
  isSameKey,
  SigningText,
  SoftwareSigner,
  solanaOffchain,
  verify,
} from "@estoc/identity";
import { encodeObject, type Link, linkOf } from "@estoc/object";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase, nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost } from "@estoc/task";
import { describe, expect, it, onTestFinished } from "vitest";
import { holdUnderRoot } from "../../store/test/hold-under-root.ts";
import { generateKey, signerFor } from "../src/index.ts";

const schemes = [ed25519, eip191, solanaOffchain];
const { keys, secretKeys } = identityKit;
const text = SigningText.fromIdentity(linkOf(new Uint8Array(32).fill(7)));

const newQueryable = () => new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());

function keysOver(queryable = newQueryable()) {
  const host = new ActionHost(queryable, () => 0);
  return {
    generate: async (scheme: CurveScheme) => {
      const { result } = await host.perform(
        generateKey,
        encodeObject(generateKey.requestSchema, { scheme: scheme.name }),
      );
      return keys.read(await result.readLinkedObject(result.data.key.link));
    },
    signerFor: async (key: Link<unknown>) => signerFor(key, await host.reading()),
  };
}

describe("the signer for a key", () => {
  it.each(schemes)("is one the key verifies, for a key generated in $name", async (scheme) => {
    const storedKeys = keysOver();
    const key = await storedKeys.generate(scheme);
    const signer = await storedKeys.signerFor(key.link);
    expect(isSameKey(signer.publicKey, key)).toBe(true);
    expect(verify(key, text, await signer.sign(text))).toBe(true);
  });

  it("is refused where the store records the Secret Key of another key and not of it", async () => {
    const storedKeys = keysOver();
    await storedKeys.generate(ed25519);
    const other = keys.encode(SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1)).publicKey);
    await expect(storedKeys.signerFor(other.link)).rejects.toThrow(`the store records no Secret Key of ${other.link}`);
  });

  it("is given for each key that the store records the Secret Key of, by a store opened again on its file", async () => {
    const folder = await mkdtemp(join(tmpdir(), "keyring-"));
    onTestFinished(() => rm(folder, { recursive: true }));
    const open = () => new BlobsBackend(nodeDatabase(join(folder, "blobs.db")));
    const first = open();
    const storedKeys = keysOver(new TableQueryable(new Store(first), nodeMemoryDatabase()));
    const generatedKeys = [await storedKeys.generate(ed25519), await storedKeys.generate(ed25519)];
    first.close();
    const again = open();
    onTestFinished(() => again.close());
    const keysOpenedAgain = keysOver(new TableQueryable(new Store(again), nodeMemoryDatabase()));
    for (const key of generatedKeys) {
      const signer = await keysOpenedAgain.signerFor(key.link);
      expect(verify(key, text, await signer.sign(text))).toBe(true);
    }
  });

  it("is refused where the Secret Key only came to the store, with its Secret", async () => {
    const queryable = newQueryable();
    const { object, key } = secretKeys.encode(ed25519, new Uint8Array(32).fill(1));
    await holdUnderRoot(queryable.store, object);
    await expect(keysOver(queryable).signerFor(key.link)).rejects.toThrow(
      `the store records no Secret Key of ${key.link}`,
    );
  });
});
