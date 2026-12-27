import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CurveScheme,
  curveScheme,
  ed25519,
  ed25519Curve,
  eip191,
  identityKit,
  isSameKey,
  SigningText,
  SoftwareSigner,
  solanaOffchain,
  verify,
} from "@estoc/identity";
import { DataObject, type Link, linkOf } from "@estoc/object";
import { BlobsBackend } from "@estoc/store";
import { nodeDatabase, nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { Tasks } from "@estoc/task";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { statementLinksIn } from "../../record/test/statements-read.ts";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import { GenerateKeyTask, signerFor } from "../src/index.ts";

const schemes = [ed25519, eip191, solanaOffchain];
const { keys, secretKeys } = identityKit;
const text = SigningText.fromIdentity(linkOf(new Uint8Array(32).fill(7)));

const newQueryable = () =>
  new TableQueryable(newRecordStore(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());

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
    expect(await statementLinksIn(queryable)).toEqual([]);
  });

  it("records the Secret Key of the key it gives, and writes the Secret with it", async () => {
    const queryable = newQueryable();
    const key = await keysOver(queryable).generate(ed25519);
    const statements = await statementLinksIn(queryable);
    const [statement, ...others] = statements;
    assert.exists(statement);
    expect(others).toEqual([]);
    const { data } = new DataObject(await (await queryable.store.snapshot()).readObject(statement), secretKeys.schema);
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
    expect(isSameKey(signer.publicKey, key)).toBe(true);
    expect(verify(key, text, await signer.sign(text))).toBe(true);
  });

  it("is undefined where the store records the Secret Key of another key and not of it", async () => {
    const storedKeys = keysOver();
    await storedKeys.generate(ed25519);
    const other = keys.encode(SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1)).publicKey);
    expect(await storedKeys.signerFor(other.link)).toBeUndefined();
  });

  it("is given for each key that the store records the Secret Key of, by a store opened again on its file", async () => {
    const folder = await mkdtemp(join(tmpdir(), "keyring-"));
    onTestFinished(() => rm(folder, { recursive: true }));
    const open = () => new BlobsBackend(nodeDatabase(join(folder, "blobs.db")));
    const first = open();
    const storedKeys = keysOver(new TableQueryable(newRecordStore(first), nodeMemoryDatabase()));
    const generatedKeys = [await storedKeys.generate(ed25519), await storedKeys.generate(ed25519)];
    first.close();
    const again = open();
    onTestFinished(() => again.close());
    const keysOpenedAgain = keysOver(new TableQueryable(newRecordStore(again), nodeMemoryDatabase()));
    for (const key of generatedKeys) {
      const signer = await keysOpenedAgain.signerFor(key.link);
      assert.exists(signer);
      expect(verify(key, text, await signer.sign(text))).toBe(true);
    }
  });

  it("is undefined where the Secret Key only came to the store, with its Secret", async () => {
    const queryable = newQueryable();
    const { object, key } = secretKeys.encode(ed25519, new Uint8Array(32).fill(1));
    await wrappedStoreOf(queryable.store).commit({ roots: [object] });
    expect(await keysOver(queryable).signerFor(key.link)).toBeUndefined();
  });
});
