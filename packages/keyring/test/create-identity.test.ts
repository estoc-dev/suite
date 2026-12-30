import { curveScheme, ed25519, ed25519Curve, eip191, identityKit, solanaOffchain } from "@estoc/identity";
import { encodeObject, objectFitting } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { FunctionTable, type Queryable, QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { earliestArrivals, Tasks, writtenObjectSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { readRootLinks } from "../../query/test/links-read.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { actorFor, CreateIdentityTask, createIdentity } from "../src/index.ts";

const schemes = [ed25519, eip191, solanaOffchain];
const { secretKeys, signedIdentities } = identityKit;
const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });
const NOW = 1_700_000_000_000;

const newQueryable = (backend = new BlobsBackend(nodeMemoryDatabase())) =>
  new TableQueryable(new Store(backend), nodeMemoryDatabase(), new FunctionTable(peopleFunctions));
const tasksOver = (queryable: Queryable) => new Tasks(queryable, () => NOW);

describe("Create Identity", () => {
  it.each(schemes)(
    "gives a first identity version at the time of the reading, whose root is a key in the scheme named $name",
    async (scheme) => {
      const queryable = newQueryable();
      const { result } = await createIdentity.perform(
        tasksOver(queryable),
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
    const { result } = await createIdentity.perform(
      tasksOver(queryable),
      encodeObject(createIdentity.requestSchema, { scheme: ed25519.name }),
    );
    const { link, identity } = await signedIdentities.read(
      await (await queryable.store.readHead()).readObject(result.data.signedIdentity.link),
    );

    const reading = await tasksOver(queryable).reading();
    const actor = await actorFor(link, reading);
    expect(actor.identifier).toBe(identity.identifier);
    const signature = await actor.sign(note, reading);
    expect(signature.signedIdentity.link).toBe(link);
    expect(signature.key.link).toBe(identity.root.link);
  });

  it("gives a Signed Identity whose earliest arrival is at the time of the reading", async () => {
    const queryable = newQueryable();
    const { result } = await createIdentity.perform(
      tasksOver(queryable),
      encodeObject(createIdentity.requestSchema, { scheme: ed25519.name }),
    );
    const { signedIdentity } = result.data;
    const arrivals = earliestArrivals.rowsWhere("object", signedIdentity.link);
    const times: number[] = [];
    for (const { data } of await readRows(new QueryableSnapshot(queryable, await queryable.store.readHead()), arrivals))
      times.push(data.at);
    expect(times).toEqual([NOW]);
  });

  it("commits the Secret Key of its root and a Written Object of the Signed Identity in one batch, and nothing else", async () => {
    let putCount = 0;
    const queryable = newQueryable(
      new (class extends BlobsBackend {
        override put(...given: Parameters<BlobsBackend["put"]>): Promise<void> {
          putCount += 1;
          return super.put(...given);
        }
      })(nodeMemoryDatabase()),
    );
    const { result, commits } = await createIdentity.perform(
      tasksOver(queryable),
      encodeObject(createIdentity.requestSchema, { scheme: ed25519.name }),
    );
    expect(putCount).toBe(1);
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
      createIdentity.perform(tasksOver(queryable), encodeObject(createIdentity.requestSchema, { scheme: "ed448" })),
    ).rejects.toThrow(/ed448/);
    expect(await readRootLinks(queryable)).toEqual([]);
  });
});

describe("CreateIdentityTask", () => {
  it("gives no identity whose root is in a scheme that a curve signs in and the suite does not write, and records nothing", async () => {
    const queryable = newQueryable();
    const elsewhere = curveScheme("ed25519-elsewhere", ed25519Curve, ed25519.message);
    await expect(tasksOver(queryable).run(new CreateIdentityTask(elsewhere))).rejects.toThrow(/not one written here/);
    expect(await readRootLinks(queryable)).toEqual([]);
  });
});
