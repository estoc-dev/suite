import { CollectionQueryable } from "@estoc/collection";
import { ed25519, eip191, identityKit, solanaOffchain, verify } from "@estoc/identity";
import { type Link, readObject } from "@estoc/object";
import { recordedStatements } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { perform, Tasks } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { generateKey, signerFor } from "../src/index.ts";

const schemes = [ed25519, eip191, solanaOffchain];
const { keys, secretKeys } = identityKit;
const digest = new Uint8Array(32).fill(7);

const newQueryable = () => new CollectionQueryable(new Store(new BlobsBackend(nodeDatabase())));
const tasksOver = (queryable: CollectionQueryable) => new Tasks(queryable, () => 0);

const recordsOf = async (queryable: CollectionQueryable): Promise<Link<unknown>[]> =>
  queryable.sourceAt(await queryable.store.snapshot()).membersOf(recordedStatements);

describe("Generate Key", () => {
  it.each(schemes)(
    "gives a key in the scheme named $name, whose signer a later reading of the store gives",
    async (scheme) => {
      const queryable = newQueryable();
      const { result } = await perform(tasksOver(queryable), generateKey, { scheme: scheme.name });
      const key = await keys.read(result.data.key.link, queryable.store);
      expect(key.scheme).toBe(scheme);
      const signer = await signerFor(key.link, await tasksOver(queryable).reading());
      assert.exists(signer);
      expect(verify(key, digest, await signer.sign(digest))).toBe(true);
    },
  );

  it("commits the Secret Key of the key it gives, and nothing else", async () => {
    const queryable = newQueryable();
    const { result, commits } = await perform(tasksOver(queryable), generateKey, { scheme: ed25519.name });
    expect(commits).toEqual(await recordsOf(queryable));
    expect(commits).toHaveLength(1);
    const { data } = await readObject(queryable.store, commits[0] as Link<unknown>, secretKeys.schema);
    expect(data.key.link).toBe(result.data.key.link);
  });

  it("fails for a name no scheme has, and records nothing", async () => {
    const queryable = newQueryable();
    await expect(perform(tasksOver(queryable), generateKey, { scheme: "ed448" })).rejects.toThrow(/ed448/);
    expect(await recordsOf(queryable)).toEqual([]);
  });
});
