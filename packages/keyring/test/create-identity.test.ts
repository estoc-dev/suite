import { ed25519, eip191, identityKit, solanaOffchain } from "@estoc/identity";
import { DataObject, encodeObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost, writtenObjectSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { readRootLinks } from "../../query/test/links-read.ts";
import { createIdentity, signerFor } from "../src/index.ts";

const schemes = [ed25519, eip191, solanaOffchain];
const { identities, secretKeys, signatures } = identityKit;
const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });
const NOW = 1_700_000_000_000;

const newQueryable = () => new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
const hostOver = (queryable: Queryable) => new ActionHost(queryable, () => NOW);
const requestOf = (scheme: string) => encodeObject(createIdentity.requestSchema, { scheme });

describe("Create Identity", () => {
  it.each(schemes)(
    "gives an Identity of a key in the scheme named $name, which a later reading of the store signs as",
    async (scheme) => {
      const queryable = newQueryable();
      const { result } = await hostOver(queryable).perform(createIdentity, requestOf(scheme.name));
      const reading = await hostOver(queryable).reading();
      const identity = await identities.read(await reading.readObject(result.data.identity.link));
      expect(identity.key.scheme).toBe(scheme);
      const signature = await signatures.sign(note, await signerFor(identity.key.link, reading));
      expect(signature.identity.link).toBe(identity.link);
    },
  );

  it("commits the Secret Key of its key and a Written Object of the Identity at the time that the clock gives, and nothing else", async () => {
    const queryable = newQueryable();
    const { result, roots } = await hostOver(queryable).perform(createIdentity, requestOf(ed25519.name));
    const [secretKey, writtenObject, ...others] = roots;
    assert.exists(secretKey);
    assert.exists(writtenObject);
    expect(others).toEqual([]);
    expect(await readRootLinks(queryable)).toEqual([secretKey.link, writtenObject.link].sort());
    const identity = await identities.read(await result.readLinkedObject(result.data.identity.link));
    expect(new DataObject(secretKey, secretKeys.schema).data.key.link).toBe(identity.key.link);
    expect(new DataObject(writtenObject, writtenObjectSchema).data).toEqual({ object: result.data.identity, at: NOW });
  });

  it("fails for a name no scheme has, and records nothing", async () => {
    const queryable = newQueryable();
    await expect(hostOver(queryable).perform(createIdentity, requestOf("ed448"))).rejects.toThrow(/ed448/);
    expect(await readRootLinks(queryable)).toEqual([]);
  });
});
