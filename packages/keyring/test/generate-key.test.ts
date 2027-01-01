import { ed25519, eip191, identityKit, solanaOffchain } from "@estoc/identity";
import { DataObject, encodeObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { readRootLinks } from "../../query/test/links-read.ts";
import { generateKey, keyringServices } from "../src/index.ts";
import { signAt } from "./signing.ts";

const schemes = [ed25519, eip191, solanaOffchain];
const { identities, keys, secretKeys, signatures } = identityKit;
const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });

const newQueryable = () => new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
const hostOver = (queryable: Queryable) => new ActionHost(queryable, () => 0, keyringServices);

describe("Generate Key", () => {
  it.each(schemes)("gives a key in the scheme named $name, which the store signs with", async (scheme) => {
    const queryable = newQueryable();
    const { result } = await hostOver(queryable).perform(
      generateKey,
      encodeObject(generateKey.requestSchema, { scheme: scheme.name }),
    );
    const key = await keys.read(await (await queryable.store.readHead()).readObject(result.data.key.link));
    expect(key.scheme).toBe(scheme);
    const identity = identities.encode(key);
    const signature = await signatures.read(await signAt(hostOver(queryable), queryable, identity, note));
    expect(signature.identity.key.link).toBe(key.link);
  });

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
