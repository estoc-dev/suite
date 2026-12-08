import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CollectionQueryable, recordedStatements } from "@estoc/collection";
import {
  type CurveScheme,
  curveScheme,
  ed25519,
  ed25519Curve,
  eip191,
  identityKit,
  isSameKey,
  SoftwareSigner,
  solanaOffchain,
  verify,
} from "@estoc/identity";
import { type Link, readObject } from "@estoc/object";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { Tasks } from "@estoc/task";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { GenerateKeyTask, signerFor } from "../src/index.ts";

const schemes = [ed25519, eip191, solanaOffchain];
const { keys, secretKeys } = identityKit;
const digest = new Uint8Array(32).fill(7);

const newQueryable = () => new CollectionQueryable(new Store(new BlobsBackend(nodeDatabase())));

function keysOver(queryable = newQueryable()) {
  const tasks = new Tasks(queryable, () => 0);
  return {
    generate: (scheme: CurveScheme) => tasks.run(new GenerateKeyTask(scheme)),
    signerFor: async (key: Link<unknown>) => signerFor(key, await tasks.reading()),
  };
}

describe("GenerateKeyTask", () => {
  it("gives no key in a scheme that a curve signs in and the suite does not write, and records nothing", async () => {
    const queryable = newQueryable();
    const elsewhere = curveScheme("ed25519-elsewhere", ed25519Curve, ed25519.message);
    await expect(keysOver(queryable).generate(elsewhere)).rejects.toThrow(/not one written here/);
    expect(
      await recordedStatements.boundTo(queryable.collectionOf(await queryable.store.snapshot())).members(),
    ).toEqual([]);
  });

  it("records the Secret Key of the key it gives, and writes the Secret with it", async () => {
    const queryable = newQueryable();
    const key = await keysOver(queryable).generate(ed25519);
    const statements = await recordedStatements
      .boundTo(queryable.collectionOf(await queryable.store.snapshot()))
      .members();
    expect(statements).toHaveLength(1);
    const { data } = await readObject(queryable.store, statements[0] as Link<unknown>, secretKeys.schema);
    expect(data.key.link).toBe(key.link);
    expect(await queryable.store.get(data.secret.link)).toBeDefined();
  });
});

describe("the signer for a key", () => {
  it.each(schemes)("is one the key verifies, for a key generated in $name", async (scheme) => {
    const storedKeys = keysOver();
    const key = await storedKeys.generate(scheme);
    const signer = await storedKeys.signerFor(key.link);
    assert.exists(signer);
    expect(isSameKey(signer.key, key)).toBe(true);
    expect(verify(key, digest, await signer.sign(digest))).toBe(true);
  });

  it("is undefined where the store records the Secret Key of another key and not of it", async () => {
    const storedKeys = keysOver();
    await storedKeys.generate(ed25519);
    const other = keys.encode(SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1)).key);
    expect(await storedKeys.signerFor(other.link)).toBeUndefined();
  });

  it("is given for each key that the store records the Secret Key of, by a store opened again on its file", async () => {
    const folder = await mkdtemp(join(tmpdir(), "keyring-"));
    onTestFinished(() => rm(folder, { recursive: true }));
    const open = () => new BlobsBackend(nodeDatabase(join(folder, "blobs.db")));
    const first = open();
    const storedKeys = keysOver(new CollectionQueryable(new Store(first)));
    const generatedKeys = [await storedKeys.generate(ed25519), await storedKeys.generate(ed25519)];
    first.close();
    const again = open();
    onTestFinished(() => again.close());
    const keysOpenedAgain = keysOver(new CollectionQueryable(new Store(again)));
    for (const key of generatedKeys) {
      const signer = await keysOpenedAgain.signerFor(key.link);
      assert.exists(signer);
      expect(verify(key, digest, await signer.sign(digest))).toBe(true);
    }
  });

  it("is undefined where the Secret Key only came to the store, with its Secret", async () => {
    const queryable = newQueryable();
    const { link, key, blobs } = secretKeys.encode(ed25519, new Uint8Array(32).fill(1));
    await queryable.store.commit({ roots: [link], blobs });
    expect(await keysOver(queryable).signerFor(key.link)).toBeUndefined();
  });
});
