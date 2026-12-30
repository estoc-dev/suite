import { ed25519, eip191, identityKit, SigningText, solanaOffchain, verify } from "@estoc/identity";
import { DataObject, encodeObject, linkOf } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { readRootLinks } from "../../query/test/links-read.ts";
import { generateKey, signerFor } from "../src/index.ts";

const schemes = [ed25519, eip191, solanaOffchain];
const { keys, secretKeys } = identityKit;
const text = SigningText.fromIdentity(linkOf(new Uint8Array(32).fill(7)));

const newQueryable = () => new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
const hostOver = (queryable: Queryable) => new ActionHost(queryable, () => 0);

describe("Generate Key", () => {
  it.each(schemes)(
    "gives a key in the scheme named $name, whose signer a later reading of the store gives",
    async (scheme) => {
      const queryable = newQueryable();
      const { result } = await hostOver(queryable).perform(
        generateKey,
        encodeObject(generateKey.requestSchema, { scheme: scheme.name }),
      );
      const key = await keys.read(await (await queryable.store.readHead()).readObject(result.data.key.link));
      expect(key.scheme).toBe(scheme);
      const signer = await signerFor(key.link, await hostOver(queryable).reading());
      assert.exists(signer);
      expect(verify(key, text, await signer.sign(text))).toBe(true);
    },
  );

  it("commits the Secret Key of the key it gives, with its Secret, and nothing else", async () => {
    const queryable = newQueryable();
    const { result, roots } = await hostOver(queryable).perform(
      generateKey,
      encodeObject(generateKey.requestSchema, { scheme: ed25519.name }),
    );
    const commits = roots.map(({ link }) => link);
    expect(commits).toEqual(await readRootLinks(queryable));
    const [commit, ...others] = commits;
    assert.exists(commit);
    expect(others).toEqual([]);
    const { data } = new DataObject(await (await queryable.store.readHead()).readObject(commit), secretKeys.schema);
    expect(data.key.link).toBe(result.data.key.link);
    expect(await queryable.store.get(data.secret.link)).toBeDefined();
  });

  it("fails for a name no scheme has, and records nothing", async () => {
    const queryable = newQueryable();
    await expect(
      hostOver(queryable).perform(generateKey, encodeObject(generateKey.requestSchema, { scheme: "ed448" })),
    ).rejects.toThrow(/ed448/);
    expect(await readRootLinks(queryable)).toEqual([]);
  });
});
