import { curveScheme, ed25519, ed25519Curve, eip191, identityKit, solanaOffchain } from "@estoc/identity";
import { encodeObject, objectFitting } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { FunctionTable, type Queryable, QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table";
import { earliestArrivals, perform, Tasks, writtenObjectSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { recordedStatementsIn } from "../../query/test/links-read.ts";
import { actorFor, CreateIdentityTask, createIdentity } from "../src/index.ts";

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
const tasksOver = (queryable: Queryable, tellRevision?: (revision: number) => void) =>
  new Tasks(queryable, () => NOW, tellRevision);

describe("Create Identity", () => {
  it.each(schemes)(
    "gives a first identity version at the time of the reading, whose root is a key in the scheme named $name",
    async (scheme) => {
      const queryable = newQueryable();
      const { result } = await perform(
        tasksOver(queryable),
        createIdentity,
        encodeObject(createIdentity.requestSchema, { scheme: scheme.name }),
      );
      const { identity } = await signedIdentities.read(
        await (await queryable.store.snapshot()).readObject(result.data.signedIdentity.link),
        await queryable.store.snapshot(),
      );
      expect(identity.root.scheme).toBe(scheme);
      expect(identity.prior).toBeUndefined();
      expect(identity.agents).toEqual([]);
      expect(identity.at).toBe(NOW);
    },
  );

  it("gives a Signed Identity that an actor signs as in a later reading, by its root", async () => {
    const queryable = newQueryable();
    const { result } = await perform(
      tasksOver(queryable),
      createIdentity,
      encodeObject(createIdentity.requestSchema, { scheme: ed25519.name }),
    );
    const { link, identity } = await signedIdentities.read(
      await (await queryable.store.snapshot()).readObject(result.data.signedIdentity.link),
      await queryable.store.snapshot(),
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
    const { result } = await perform(
      tasksOver(queryable),
      createIdentity,
      encodeObject(createIdentity.requestSchema, { scheme: ed25519.name }),
    );
    const { signedIdentity } = result.data;
    const arrivals = earliestArrivals.rowsWhere("object", signedIdentity.link);
    const times: number[] = [];
    for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsOf(arrivals))
      times.push(data.at);
    expect(times).toEqual([NOW]);
  });

  it("commits the Signed Identity, the Secret Key of its root and a Written Object of it at once, and nothing else", async () => {
    const queryable = newQueryable();
    const revisions: number[] = [];
    const tasks = tasksOver(queryable, (revision) => revisions.push(revision));
    const { result, commits } = await perform(
      tasks,
      createIdentity,
      encodeObject(createIdentity.requestSchema, { scheme: ed25519.name }),
    );
    expect(revisions).toHaveLength(1);
    const { link, identity } = await signedIdentities.read(
      await (await queryable.store.snapshot()).readObject(result.data.signedIdentity.link),
      await queryable.store.snapshot(),
    );
    const [first, ...statements] = commits;
    expect(first).toBe(link);
    expect(statements.toSorted()).toEqual(await recordedStatementsIn(queryable));
    expect(statements).toHaveLength(2);

    const [secretKey, written] = statements;
    assert.exists(secretKey);
    assert.exists(written);
    const secretKeyObject = await objectFitting(
      await (await queryable.store.snapshot()).readObject(secretKey),
      secretKeys.schema,
    );
    assert.exists(secretKeyObject);
    expect(secretKeyObject.data.key.link).toBe(identity.root.link);
    const writtenObject = await objectFitting(
      await (await queryable.store.snapshot()).readObject(written),
      writtenObjectSchema,
    );
    assert.exists(writtenObject);
    expect(writtenObject.data.object.link).toBe(link);
  });

  it("fails for a name no scheme has, and records nothing", async () => {
    const queryable = newQueryable();
    await expect(
      perform(tasksOver(queryable), createIdentity, encodeObject(createIdentity.requestSchema, { scheme: "ed448" })),
    ).rejects.toThrow(/ed448/);
    expect(await recordedStatementsIn(queryable)).toEqual([]);
  });
});

describe("CreateIdentityTask", () => {
  it("gives no identity whose root is in a scheme that a curve signs in and the suite does not write, and records nothing", async () => {
    const queryable = newQueryable();
    const elsewhere = curveScheme("ed25519-elsewhere", ed25519Curve, ed25519.message);
    await expect(tasksOver(queryable).run(new CreateIdentityTask(elsewhere))).rejects.toThrow(/not one written here/);
    expect(await recordedStatementsIn(queryable)).toEqual([]);
  });
});
