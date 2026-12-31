import { ed25519, type SignedIdentity, SoftwareSigner } from "@estoc/identity";
import { encodeObject } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { FunctionTable, type Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost, type Reading } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { publish } from "../../identity/test/fixtures.ts";
import { actorFor, generateKey, signerFor } from "../src/index.ts";

const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });

const walletRoot = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));

const newQueryable = () =>
  new TableQueryable(
    new Store(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(peopleFunctions),
  );

const hostOf = (queryable: Queryable) => new ActionHost(queryable, () => 0);

const readingOf = (queryable: Queryable): Promise<Reading> => hostOf(queryable).reading();

const hold = (queryable: Queryable, { object }: SignedIdentity) => queryable.store.commit({ roots: [object], at: 0 });

async function generateSigner(queryable: Queryable) {
  const request = encodeObject(generateKey.requestSchema, { scheme: ed25519.name });
  const { link } = (await hostOf(queryable).perform(generateKey, request)).result.data.key;
  const signer = await signerFor(link, await readingOf(queryable));
  if (signer === undefined) throw new Error(`the store records no Secret Key of ${link}, which was just generated`);
  return signer;
}

describe("the actor for a signed identity", () => {
  it("signs as that identity when the snapshot of the reading records the Secret Key of its root", async () => {
    const queryable = newQueryable();
    const signedIdentity = await publish(await generateSigner(queryable), { at: 0 });
    await hold(queryable, signedIdentity);

    const reading = await readingOf(queryable);
    const actor = await actorFor(signedIdentity.object, reading);
    expect(actor.identifier).toBe(signedIdentity.identity.identifier);
    const signature = await actor.sign(note, reading);
    expect(signature.signedIdentity.link).toBe(signedIdentity.link);
    expect(signature.signedObject).toBe(note.link);
  });

  it("signs as the identity version current in each reading it signs in, where the one given is one that it follows", async () => {
    const queryable = newQueryable();
    const root = await generateSigner(queryable);
    const first = await publish(root, { at: 1_000 });
    await hold(queryable, first);
    const earlier = await readingOf(queryable);
    const actor = await actorFor(first.object, earlier);

    const next = await publish(root, { prior: first, at: 2_000 });
    await hold(queryable, next);
    expect((await actor.sign(note, await readingOf(queryable))).signedIdentity.link).toBe(next.link);
    expect((await actor.sign(note, earlier)).signedIdentity.link).toBe(first.link);
  });

  it("is made for a signed identity that the reading does not hold, and signs as the identity version current there", async () => {
    const queryable = newQueryable();
    const root = await generateSigner(queryable);
    const first = await publish(root, { at: 1_000 });
    await hold(queryable, first);
    const reading = await readingOf(queryable);
    const next = await publish(root, { prior: first, at: 2_000 });

    const actor = await actorFor(next.object, reading);
    expect(actor.identifier).toBe(first.identity.identifier);
    expect((await actor.sign(note, reading)).signedIdentity.link).toBe(first.link);
  });

  it("signs nothing in a reading that holds no identity version of its identifier", async () => {
    const queryable = newQueryable();
    const first = await publish(await generateSigner(queryable), { at: 1_000 });
    const reading = await readingOf(queryable);
    await expect((await actorFor(first.object, reading)).sign(note, reading)).rejects.toThrow(
      `the reader holds no identity version of ${first.identity.identifier}`,
    );
  });

  it("is not made in a reading whose snapshot records no Secret Key of its root", async () => {
    const queryable = newQueryable();
    await generateSigner(queryable);
    const signedIdentity = await publish(walletRoot, { at: 1_000 });
    await hold(queryable, signedIdentity);
    await expect(actorFor(signedIdentity.object, await readingOf(queryable))).rejects.toThrow(
      `the store records no Secret Key of ${signedIdentity.identity.identifier}`,
    );
  });
});
