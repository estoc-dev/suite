import {
  ed25519,
  identityKit,
  isSameKey,
  loadIdentity,
  type SignedIdentityObject,
  SoftwareSigner,
} from "@estoc/identity";
import { AbsentBlob, encodeObject } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { schema, string } from "@estoc/schema";
import { FunctionTable, SqliteBackend, Store, type Task, Tasks } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { describe, expect, it } from "vitest";
import { actorFor, Keyring } from "../src/index.ts";

const { publish, secretKeys } = identityKit;
const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });

// A root whose Secret Key no store records, as that of a wallet.
const wallet = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const keyOutside = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2)).key;

const newStore = () => new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(peopleFunctions));

/** A task of `store`, kept after its run: it reads what the store held when it was run. */
const taskOf = (store: Store): Promise<Task> => new Tasks(store, () => 0).run(async (task) => task);

const hold = (store: Store, { link, blobs }: SignedIdentityObject) => store.write({ roots: [link], blobs });

const generateKey = async (store: Store) => new Keyring(secretKeys).generate(ed25519, await taskOf(store));

async function generateSigner(store: Store) {
  const keyring = new Keyring(secretKeys);
  const key = await generateKey(store);
  const signer = await keyring.signerFor(key.link, await taskOf(store));
  if (signer === undefined) throw new Error("a keyring signs with a key it generated");
  return signer;
}

describe("the actor for a signed identity", () => {
  it("signs as that identity, by its root when the snapshot of the task records the Secret Key of it", async () => {
    const store = newStore();
    const root = await generateSigner(store);
    const agent = await generateKey(store);
    const signedIdentity = await publish(root, { agents: [agent], at: 0 });
    await hold(store, signedIdentity);

    const task = await taskOf(store);
    const actor = await actorFor(signedIdentity.link, task);
    expect(actor.identifier).toBe(signedIdentity.identity.identifier);
    const signature = await actor.sign(note, task);
    expect(signature.signedIdentity.link).toBe(signedIdentity.link);
    expect(signature.key.link).toBe(signedIdentity.identity.root.link);
    expect(signature.object).toBe(note.link);
  });

  it("signs by the first agent listed whose Secret Key the snapshot records, when it records none of the root", async () => {
    const store = newStore();
    const [first, second] = [await generateKey(store), await generateKey(store)];
    const signedIdentity = await publish(wallet, { agents: [keyOutside, first, second], at: 0 });
    await hold(store, signedIdentity);

    const task = await taskOf(store);
    const signature = await (await actorFor(signedIdentity.link, task)).sign(note, task);
    expect(isSameKey(signature.key, first)).toBe(true);
  });

  it("signs by a key of the identity version that is current, where the one given is one that it follows", async () => {
    const store = newStore();
    const [former, current] = [await generateKey(store), await generateKey(store)];
    const listing = await publish(wallet, { agents: [former], at: 1_000 });
    const removal = await publish(wallet, { prior: listing, agents: [current], at: 2_000 });
    await hold(store, removal);

    const task = await taskOf(store);
    const signature = await (await actorFor(listing.link, task)).sign(note, task);
    expect(signature.signedIdentity.link).toBe(removal.link);
    expect(isSameKey(signature.key, current)).toBe(true);
  });

  it("is not made for a signed identity that the snapshot of the task does not hold, whatever a later task has read", async () => {
    const store = newStore();
    const root = await generateSigner(store);
    // Published by another kit than the one the actor reads by, which has read neither version.
    const elsewhere = loadIdentity([ed25519]);
    const first = await elsewhere.publish(root, { at: 1_000 });
    await hold(store, first);
    const earlier = await taskOf(store);
    const next = await elsewhere.publish(root, { prior: first, at: 2_000 });
    await hold(store, next);

    await expect(actorFor(next.link, earlier)).rejects.toThrow(AbsentBlob);
    expect((await actorFor(next.link, await taskOf(store))).identifier).toBe(first.identity.identifier);
    await expect(actorFor(next.link, earlier)).rejects.toThrow(AbsentBlob);
  });

  it("is not made in a task whose snapshot records the Secret Key of no key that the current identity version lists", async () => {
    const store = newStore();
    const former = await generateKey(store);
    const listing = await publish(wallet, { agents: [former], at: 1_000 });
    const removal = await publish(wallet, { prior: listing, agents: [keyOutside], at: 2_000 });
    await hold(store, removal);

    await expect(actorFor(listing.link, await taskOf(store))).rejects.toThrow(removal.link);
  });

  it("signs nothing in a later task whose current identity version lists no key that its snapshot records", async () => {
    const store = newStore();
    const former = await generateKey(store);
    const listing = await publish(wallet, { agents: [former], at: 1_000 });
    await hold(store, listing);
    const actor = await actorFor(listing.link, await taskOf(store));

    const removal = await publish(wallet, { prior: listing, agents: [keyOutside], at: 2_000 });
    await hold(store, removal);
    await expect(actor.sign(note, await taskOf(store))).rejects.toThrow(removal.link);
  });

  it("chooses its key in each task it signs in, by the identity version current there and the keys recorded there", async () => {
    const store = newStore();
    const former = await generateKey(store);
    const listing = await publish(wallet, { agents: [former], at: 1_000 });
    await hold(store, listing);
    const earlier = await taskOf(store);
    const actor = await actorFor(listing.link, earlier);
    expect(isSameKey((await actor.sign(note, earlier)).key, former)).toBe(true);

    const current = await generateKey(store);
    const removal = await publish(wallet, { prior: listing, agents: [current], at: 2_000 });
    await hold(store, removal);
    const later = await actor.sign(note, await taskOf(store));
    expect(later.signedIdentity.link).toBe(removal.link);
    expect(isSameKey(later.key, current)).toBe(true);
    expect((await actor.sign(note, earlier)).signedIdentity.link).toBe(listing.link);
  });
});
