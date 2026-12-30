import { ed25519, eip191, identityKit, solanaOffchain } from "@estoc/identity";
import { encodeObject, objectFitting } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { arrivals, FunctionTable, type Queryable, QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost, writtenObjectSchema } from "@estoc/task";
import { assert, describe, expect, it, vi } from "vitest";
import { readRootLinks } from "../../query/test/links-read.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { actorFor, createIdentity } from "../src/index.ts";

const schemes = [ed25519, eip191, solanaOffchain];
const { secretKeys, signedIdentities } = identityKit;
const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });
const NOW = 1_700_000_000_000;

const newQueryable = () =>
  new TableQueryable(
    new Store(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(peopleFunctions),
  );
const hostOver = (queryable: Queryable) => new ActionHost(queryable, () => NOW);

describe("Create Identity", () => {
  it.each(schemes)(
    "gives a first identity version at the time that the clock gives, whose root is a key in the scheme named $name",
    async (scheme) => {
      const queryable = newQueryable();
      const { result } = await hostOver(queryable).perform(
        createIdentity,
        encodeObject(createIdentity.requestSchema, { scheme: scheme.name }),
      );
      const { identity } = await signedIdentities.read(
        await (await queryable.store.readHead()).readObject(result.data.signedIdentity.link),
      );
      expect(identity.root.scheme).toBe(scheme);
      expect(identity.prior).toBeUndefined();
      expect(identity.agents).toEqual([]);
      expect(identity.at).toBe(NOW);
    },
  );

  it("gives a Signed Identity that an actor signs as in a later reading, by its root", async () => {
    const queryable = newQueryable();
    const { result } = await hostOver(queryable).perform(
      createIdentity,
      encodeObject(createIdentity.requestSchema, { scheme: ed25519.name }),
    );
    const { link, identity } = await signedIdentities.read(
      await (await queryable.store.readHead()).readObject(result.data.signedIdentity.link),
    );

    const reading = await hostOver(queryable).reading();
    const actor = await actorFor(await reading.readObject(link), reading);
    expect(actor.identifier).toBe(identity.identifier);
    const signature = await actor.sign(note, reading);
    expect(signature.signedIdentity.link).toBe(link);
    expect(signature.key.link).toBe(identity.root.link);
  });

  it("gives a Signed Identity that arrives at the time that the clock gives", async () => {
    const queryable = newQueryable();
    const { result } = await hostOver(queryable).perform(
      createIdentity,
      encodeObject(createIdentity.requestSchema, { scheme: ed25519.name }),
    );
    const { signedIdentity } = result.data;
    const arrivalsOfIdentity = arrivals.rowsWhere("object", signedIdentity.link);
    const snapshot = new QueryableSnapshot(queryable, await queryable.store.readHead());
    const times: number[] = [];
    for (const { data } of await readRows(snapshot, arrivalsOfIdentity)) times.push(data.at);
    expect(times).toEqual([NOW]);
  });

  it("commits the Secret Key of its root and a Written Object of the Signed Identity in one batch, and nothing else", async () => {
    const queryable = newQueryable();
    const commit = vi.spyOn(queryable.store, "commit");
    const { result, roots } = await hostOver(queryable).perform(
      createIdentity,
      encodeObject(createIdentity.requestSchema, { scheme: ed25519.name }),
    );
    const commits = roots.map(({ link }) => link);
    expect(commit).toHaveBeenCalledTimes(1);
    const { link, identity } = await signedIdentities.read(
      await (await queryable.store.readHead()).readObject(result.data.signedIdentity.link),
    );
    expect(commits.toSorted()).toEqual(await readRootLinks(queryable));
    expect(commits).toHaveLength(2);

    const [secretKeyLink, writtenObjectLink] = commits;
    assert.exists(secretKeyLink);
    assert.exists(writtenObjectLink);
    const secretKeyObject = await objectFitting(
      await (await queryable.store.readHead()).readObject(secretKeyLink),
      secretKeys.schema,
    );
    assert.exists(secretKeyObject);
    expect(secretKeyObject.data.key.link).toBe(identity.root.link);
    const writtenObject = await objectFitting(
      await (await queryable.store.readHead()).readObject(writtenObjectLink),
      writtenObjectSchema,
    );
    assert.exists(writtenObject);
    expect(writtenObject.data.object.link).toBe(link);
  });

  it("fails for a name no scheme has, and records nothing", async () => {
    const queryable = newQueryable();
    await expect(
      hostOver(queryable).perform(createIdentity, encodeObject(createIdentity.requestSchema, { scheme: "ed448" })),
    ).rejects.toThrow(/ed448/);
    expect(await readRootLinks(queryable)).toEqual([]);
  });
});
