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
import { FunctionTable, type Reading, SqliteBackend, Store, Tasks } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { describe, expect, it } from "vitest";
import { actorFor, GenerateKeyTask, Keyring } from "../src/index.ts";

const { publish, secretKeys } = identityKit;
const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });

const walletRoot = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const keyOutside = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2)).key;

const newStore = () => new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(peopleFunctions));

const tasksOf = (store: Store) => new Tasks(store, () => 0);

const readingOf = (store: Store): Promise<Reading> => tasksOf(store).reading();

const hold = (store: Store, { link, blobs }: SignedIdentityObject) => store.commit({ roots: [link], blobs });

const generateKey = (store: Store) => tasksOf(store).run(new GenerateKeyTask(secretKeys, ed25519));

async function generateSigner(store: Store) {
  const keyring = new Keyring(secretKeys);
  const key = await generateKey(store);
  const signer = await keyring.signerFor(key.link, await readingOf(store));
  if (signer === undefined) throw new Error(`the keyring gives no signer for ${key.link}, which was just generated`);
  return signer;
}

describe("the actor for a signed identity", () => {
  it("signs as that identity, by its root when the snapshot of the reading records the Secret Key of it", async () => {
    const store = newStore();
    const root = await generateSigner(store);
    const agent = await generateKey(store);
    const signedIdentity = await publish(root, { agents: [agent], at: 0 });
    await hold(store, signedIdentity);

    const reading = await readingOf(store);
    const actor = await actorFor(signedIdentity.link, reading);
    expect(actor.identifier).toBe(signedIdentity.identity.identifier);
    const signature = await actor.sign(note, reading);
    expect(signature.signedIdentity.link).toBe(signedIdentity.link);
    expect(signature.key.link).toBe(signedIdentity.identity.root.link);
    expect(signature.object).toBe(note.link);
  });

  it("signs by the first agent listed whose Secret Key the snapshot records, when it records none of the root", async () => {
    const store = newStore();
    const [first, second] = [await generateKey(store), await generateKey(store)];
    const signedIdentity = await publish(walletRoot, { agents: [keyOutside, first, second], at: 0 });
    await hold(store, signedIdentity);

    const reading = await readingOf(store);
    const signature = await (await actorFor(signedIdentity.link, reading)).sign(note, reading);
    expect(isSameKey(signature.key, first)).toBe(true);
  });

  it("signs by a key of the identity version that is current, where the one given is one that it follows", async () => {
    const store = newStore();
    const [former, current] = [await generateKey(store), await generateKey(store)];
    const listing = await publish(walletRoot, { agents: [former], at: 1_000 });
    const removal = await publish(walletRoot, { prior: listing, agents: [current], at: 2_000 });
    await hold(store, removal);

    const reading = await readingOf(store);
    const signature = await (await actorFor(listing.link, reading)).sign(note, reading);
    expect(signature.signedIdentity.link).toBe(removal.link);
    expect(isSameKey(signature.key, current)).toBe(true);
  });

  it("is not made for a signed identity that the snapshot of the reading does not hold, whatever a later reading has read", async () => {
    const store = newStore();
    const root = await generateSigner(store);
    // why: published by another kit than the one the actor reads by, so that kit has read neither version.
    const elsewhere = loadIdentity([ed25519]);
    const first = await elsewhere.publish(root, { at: 1_000 });
    await hold(store, first);
    const earlier = await readingOf(store);
    const next = await elsewhere.publish(root, { prior: first, at: 2_000 });
    await hold(store, next);

    await expect(actorFor(next.link, earlier)).rejects.toThrow(AbsentBlob);
    expect((await actorFor(next.link, await readingOf(store))).identifier).toBe(first.identity.identifier);
    await expect(actorFor(next.link, earlier)).rejects.toThrow(AbsentBlob);
  });

  it("is not made in a reading whose snapshot records the Secret Key of no key that the current identity version lists", async () => {
    const store = newStore();
    const former = await generateKey(store);
    const listing = await publish(walletRoot, { agents: [former], at: 1_000 });
    const removal = await publish(walletRoot, { prior: listing, agents: [keyOutside], at: 2_000 });
    await hold(store, removal);

    await expect(actorFor(listing.link, await readingOf(store))).rejects.toThrow(removal.link);
  });

  it("signs nothing in a later reading whose current identity version lists no key that its snapshot records", async () => {
    const store = newStore();
    const former = await generateKey(store);
    const listing = await publish(walletRoot, { agents: [former], at: 1_000 });
    await hold(store, listing);
    const actor = await actorFor(listing.link, await readingOf(store));

    const removal = await publish(walletRoot, { prior: listing, agents: [keyOutside], at: 2_000 });
    await hold(store, removal);
    await expect(actor.sign(note, await readingOf(store))).rejects.toThrow(removal.link);
  });

  it("chooses its key in each reading it signs in, by the identity version current there and the keys recorded there", async () => {
    const store = newStore();
    const former = await generateKey(store);
    const listing = await publish(walletRoot, { agents: [former], at: 1_000 });
    await hold(store, listing);
    const earlier = await readingOf(store);
    const actor = await actorFor(listing.link, earlier);
    expect(isSameKey((await actor.sign(note, earlier)).key, former)).toBe(true);

    const current = await generateKey(store);
    const removal = await publish(walletRoot, { prior: listing, agents: [current], at: 2_000 });
    await hold(store, removal);
    const later = await actor.sign(note, await readingOf(store));
    expect(later.signedIdentity.link).toBe(removal.link);
    expect(isSameKey(later.key, current)).toBe(true);
    expect((await actor.sign(note, earlier)).signedIdentity.link).toBe(listing.link);
  });
});
