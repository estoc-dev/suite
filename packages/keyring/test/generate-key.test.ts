import { ed25519, eip191, identityKit, SigningText, solanaOffchain, verify } from "@estoc/identity";
import { DataObject, encodeObject, linkOf } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { Tasks } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { statementLinksIn } from "../../record/test/statements-read.ts";
import { newRecordStore } from "../../record/test/stores.ts";
import { generateKey, signerFor } from "../src/index.ts";

const schemes = [ed25519, eip191, solanaOffchain];
const { keys, secretKeys } = identityKit;
const text = SigningText.fromIdentity(linkOf(new Uint8Array(32).fill(7)));

const newQueryable = () =>
  new TableQueryable(newRecordStore(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
const tasksOver = (queryable: Queryable) => new Tasks(queryable, () => 0);

describe("Generate Key", () => {
  it.each(schemes)(
    "gives a key in the scheme named $name, whose signer a later reading of the store gives",
    async (scheme) => {
      const queryable = newQueryable();
      const { result } = await generateKey.perform(
        tasksOver(queryable),
        encodeObject(generateKey.requestSchema, { scheme: scheme.name }),
      );
      const key = await keys.read(await (await queryable.store.snapshot()).readObject(result.data.key.link));
      expect(key.scheme).toBe(scheme);
      const signer = await signerFor(key.link, await tasksOver(queryable).reading());
      assert.exists(signer);
      expect(verify(key, text, await signer.sign(text))).toBe(true);
    },
  );

  it("commits the Secret Key of the key it gives, and nothing else", async () => {
    const queryable = newQueryable();
    const { result, commits } = await generateKey.perform(
      tasksOver(queryable),
      encodeObject(generateKey.requestSchema, { scheme: ed25519.name }),
    );
    expect(commits).toEqual(await statementLinksIn(queryable));
    const [commit, ...others] = commits;
    assert.exists(commit);
    expect(others).toEqual([]);
    const { data } = new DataObject(await (await queryable.store.snapshot()).readObject(commit), secretKeys.schema);
    expect(data.key.link).toBe(result.data.key.link);
  });

  it("fails for a name no scheme has, and records nothing", async () => {
    const queryable = newQueryable();
    await expect(
      generateKey.perform(tasksOver(queryable), encodeObject(generateKey.requestSchema, { scheme: "ed448" })),
    ).rejects.toThrow(/ed448/);
    expect(await statementLinksIn(queryable)).toEqual([]);
  });
});
