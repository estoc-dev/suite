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
import { BlobsBackend, CollectionQueryable, OutcomesBackend, recordedStatements, Tasks } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { assert, describe, expect, it } from "vitest";
import { GenerateKeyTask, signerFor } from "../src/index.ts";

const schemes = [ed25519, eip191, solanaOffchain];
const { keys, secretKeys } = identityKit;
const digest = new Uint8Array(32).fill(7);

function keysOver(backend = new BlobsBackend(nodeDatabases())) {
  const tasks = new Tasks(new CollectionQueryable(new OutcomesBackend(backend)), () => 0);
  return {
    generate: (scheme: CurveScheme) => tasks.run(new GenerateKeyTask(scheme)),
    signerFor: async (key: Link<unknown>) => signerFor(key, await tasks.reading()),
  };
}

describe("GenerateKeyTask", () => {
  it("gives no key in a scheme that a curve signs in and the suite does not write, and records nothing", async () => {
    const backend = new BlobsBackend(nodeDatabases());
    const elsewhere = curveScheme("ed25519-elsewhere", ed25519Curve, ed25519.message);
    await expect(keysOver(backend).generate(elsewhere)).rejects.toThrow(/not one written here/);
    expect(
      await recordedStatements
        .boundTo(await new CollectionQueryable(new OutcomesBackend(backend)).snapshot())
        .members(),
    ).toEqual([]);
  });

  it("records the Secret Key of the key it gives, and writes the Secret with it", async () => {
    const backend = new BlobsBackend(nodeDatabases());
    const queryable = new CollectionQueryable(new OutcomesBackend(backend));
    const key = await keysOver(backend).generate(ed25519);
    const statements = await recordedStatements.boundTo(await queryable.snapshot()).members();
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

  it("is given for each key that the store records the Secret Key of, by a store opened again on its backend", async () => {
    const backend = new BlobsBackend(nodeDatabases());
    const first = keysOver(backend);
    const generatedKeys = [await first.generate(ed25519), await first.generate(ed25519)];
    const again = keysOver(backend);
    for (const key of generatedKeys) {
      const signer = await again.signerFor(key.link);
      assert.exists(signer);
      expect(verify(key, digest, await signer.sign(digest))).toBe(true);
    }
  });

  it("is undefined where the Secret Key only came to the store, with its Secret", async () => {
    const backend = new BlobsBackend(nodeDatabases());
    const { link, key, blobs } = secretKeys.encode(ed25519, new Uint8Array(32).fill(1));
    await new CollectionQueryable(new OutcomesBackend(backend)).store.commit({ roots: [link], blobs });
    expect(await keysOver(backend).signerFor(key.link)).toBeUndefined();
  });
});
