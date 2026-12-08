import { CollectionQueryable, FunctionTable, recordedStatements } from "@estoc/collection";
import { curveScheme, ed25519, ed25519Curve, eip191, identityKit, solanaOffchain } from "@estoc/identity";
import { encodeObject, type Link, LinkValue, readObjectNaming } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { arrivalFunctions, earliestArrivals, perform, Tasks, writtenObjectSchema } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { actorFor, CreateIdentityTask, createIdentity } from "../src/index.ts";

const schemes = [ed25519, eip191, solanaOffchain];
const { secretKeys, signedIdentities } = identityKit;
const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });
const NOW = 1_700_000_000_000;

const newQueryable = () =>
  new CollectionQueryable(
    new Store(new BlobsBackend(nodeDatabase())),
    new FunctionTable([...arrivalFunctions, ...peopleFunctions]),
  );
const tasksOver = (queryable: CollectionQueryable, tellBlobCount?: (blobCount: number) => void) =>
  new Tasks(queryable, () => NOW, tellBlobCount);

const recordsOf = async (queryable: CollectionQueryable): Promise<Link<unknown>[]> =>
  recordedStatements.boundTo(queryable.collectionOf(await queryable.store.snapshot())).members();

describe("Create Identity", () => {
  it.each(schemes)(
    "gives a first identity version at the time of the reading, whose root is a key in the scheme named $name",
    async (scheme) => {
      const queryable = newQueryable();
      const { result } = await perform(tasksOver(queryable), createIdentity, { scheme: scheme.name });
      const { identity } = await signedIdentities.read(result.data.signedIdentity.link, queryable.store);
      expect(identity.root.scheme).toBe(scheme);
      expect(identity.prior).toBeUndefined();
      expect(identity.agents).toEqual([]);
      expect(identity.at).toBe(NOW);
    },
  );

  it("gives a Signed Identity that an actor signs as in a later reading, by its root", async () => {
    const queryable = newQueryable();
    const { result } = await perform(tasksOver(queryable), createIdentity, { scheme: ed25519.name });
    const { link, identity } = await signedIdentities.read(result.data.signedIdentity.link, queryable.store);

    const reading = await tasksOver(queryable).reading();
    const actor = await actorFor(link, reading);
    expect(actor.identifier).toBe(identity.identifier);
    const signature = await actor.sign(note, reading);
    expect(signature.signedIdentity.link).toBe(link);
    expect(signature.key.link).toBe(identity.root.link);
  });

  it("gives a Signed Identity whose earliest arrival is at the time of the reading", async () => {
    const queryable = newQueryable();
    const { result } = await perform(tasksOver(queryable), createIdentity, { scheme: ed25519.name });
    const { signedIdentity } = result.data;
    const arrivals = earliestArrivals.rowsWhere("object", new LinkValue(signedIdentity.link));
    const times: number[] = [];
    for await (const { data } of arrivals.boundTo(queryable.collectionOf(await queryable.store.snapshot())))
      times.push(data.at);
    expect(times).toEqual([NOW]);
  });

  it("commits the Signed Identity, the Secret Key of its root and a Written Object of it at once, and nothing else", async () => {
    const queryable = newQueryable();
    const blobCounts: number[] = [];
    const tasks = tasksOver(queryable, (blobCount) => blobCounts.push(blobCount));
    const { result, commits } = await perform(tasks, createIdentity, { scheme: ed25519.name });
    expect(blobCounts).toHaveLength(1);
    const { link, identity } = await signedIdentities.read(result.data.signedIdentity.link, queryable.store);
    const [first, ...statements] = commits;
    expect(first).toBe(link);
    expect([...statements].sort()).toEqual((await recordsOf(queryable)).sort());
    expect(statements).toHaveLength(2);

    const [secretKey, written] = statements as [Link<unknown>, Link<unknown>];
    const secretKeyObject = await readObjectNaming(queryable.store, secretKey, secretKeys.schema);
    assert.exists(secretKeyObject);
    expect(secretKeyObject.data.key.link).toBe(identity.root.link);
    const writtenObject = await readObjectNaming(queryable.store, written, writtenObjectSchema);
    assert.exists(writtenObject);
    expect(writtenObject.data.object.link).toBe(link);
  });

  it("fails for a name no scheme has, and records nothing", async () => {
    const queryable = newQueryable();
    await expect(perform(tasksOver(queryable), createIdentity, { scheme: "ed448" })).rejects.toThrow(/ed448/);
    expect(await recordsOf(queryable)).toEqual([]);
  });
});

describe("CreateIdentityTask", () => {
  it("gives no identity whose root is in a scheme that a curve signs in and the suite does not write, and records nothing", async () => {
    const queryable = newQueryable();
    const elsewhere = curveScheme("ed25519-elsewhere", ed25519Curve, ed25519.message);
    await expect(tasksOver(queryable).run(new CreateIdentityTask(elsewhere))).rejects.toThrow(/not one written here/);
    expect(await recordsOf(queryable)).toEqual([]);
  });
});
