import { curveScheme, ed25519, ed25519Curve, eip191, identityKit, solanaOffchain } from "@estoc/identity";
import { encodeObject, type Link, LinkValue, readObjectNaming } from "@estoc/object";
import { peopleFunctions, signedIdentityArrivals } from "@estoc/people";
import { schema, string } from "@estoc/schema";
import {
  arrivalFunctions,
  FunctionTable,
  perform,
  recordedStatements,
  SqliteBackend,
  Store,
  Tasks,
  writtenObjectSchema,
} from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { assert, describe, expect, it } from "vitest";
import { actorFor, CreateIdentityTask, createIdentity } from "../src/index.ts";

const schemes = [ed25519, eip191, solanaOffchain];
const { secretKeys, signedIdentities } = identityKit;
const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });
const NOW = 1_700_000_000_000;

const newStore = () =>
  new Store(new SqliteBackend(nodeDatabases()), new FunctionTable([...arrivalFunctions, ...peopleFunctions]));
const tasksOver = (store: Store, tellBlobCount?: (blobCount: number) => void) =>
  new Tasks(store, () => NOW, tellBlobCount);

const recordsOf = async (store: Store): Promise<Link<unknown>[]> =>
  recordedStatements.boundTo(await store.snapshot()).members();

describe("Create Identity", () => {
  it.each(schemes)(
    "gives a first identity version at the time of the reading, whose root is a key in the scheme named $name",
    async (scheme) => {
      const store = newStore();
      const { result } = await perform(tasksOver(store), createIdentity, { scheme: scheme.name });
      const { identity } = await signedIdentities.read(result.data.signedIdentity.link, store);
      expect(identity.root.scheme).toBe(scheme);
      expect(identity.prior).toBeUndefined();
      expect(identity.agents).toEqual([]);
      expect(identity.isCrisis).toBe(false);
      expect(identity.at).toBe(NOW);
    },
  );

  it("gives a Signed Identity that an actor signs as in a later reading, by its root", async () => {
    const store = newStore();
    const { result } = await perform(tasksOver(store), createIdentity, { scheme: ed25519.name });
    const { link, identity } = await signedIdentities.read(result.data.signedIdentity.link, store);

    const reading = await tasksOver(store).reading();
    const actor = await actorFor(link, reading);
    expect(actor.identifier).toBe(identity.identifier);
    const signature = await actor.sign(note, reading);
    expect(signature.signedIdentity.link).toBe(link);
    expect(signature.key.link).toBe(identity.root.link);
  });

  it("gives a Signed Identity whose earliest arrival is at the time of the reading", async () => {
    const store = newStore();
    const { result } = await perform(tasksOver(store), createIdentity, { scheme: ed25519.name });
    const { signedIdentity } = result.data;
    const arrivals = signedIdentityArrivals.rowsWhere("object", new LinkValue(signedIdentity.link));
    const times: number[] = [];
    for await (const { data } of arrivals.boundTo(await store.snapshot())) times.push(data.at);
    expect(times).toEqual([NOW]);
  });

  it("commits the Signed Identity, the Secret Key of its root and a Written Object of it at once, and nothing else", async () => {
    const store = newStore();
    const blobCounts: number[] = [];
    const tasks = tasksOver(store, (blobCount) => blobCounts.push(blobCount));
    const { result, commits } = await perform(tasks, createIdentity, { scheme: ed25519.name });
    expect(blobCounts).toHaveLength(1);
    const { link, identity } = await signedIdentities.read(result.data.signedIdentity.link, store);
    const [first, ...statements] = commits;
    expect(first).toBe(link);
    expect([...statements].sort()).toEqual((await recordsOf(store)).sort());
    expect(statements).toHaveLength(2);

    const [secretKey, written] = statements as [Link<unknown>, Link<unknown>];
    const secretKeyObject = await readObjectNaming(store, secretKey, secretKeys.schema);
    assert.exists(secretKeyObject);
    expect(secretKeyObject.data.key.link).toBe(identity.root.link);
    const writtenObject = await readObjectNaming(store, written, writtenObjectSchema);
    assert.exists(writtenObject);
    expect(writtenObject.data.object.link).toBe(link);
  });

  it("fails for a name no scheme has, and records nothing", async () => {
    const store = newStore();
    await expect(perform(tasksOver(store), createIdentity, { scheme: "ed448" })).rejects.toThrow(/ed448/);
    expect(await recordsOf(store)).toEqual([]);
  });
});

describe("CreateIdentityTask", () => {
  it("gives no identity whose root is in a scheme that a curve signs in and the suite does not write, and records nothing", async () => {
    const store = newStore();
    const elsewhere = curveScheme("ed25519-elsewhere", ed25519Curve, ed25519.message);
    await expect(tasksOver(store).run(new CreateIdentityTask(elsewhere))).rejects.toThrow(/not one written here/);
    expect(await recordsOf(store)).toEqual([]);
  });
});
