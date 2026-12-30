import { ed25519, identityKit, isSameKey, type SignedIdentity, SoftwareSigner } from "@estoc/identity";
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
import { actorFor, generateKey as generateKeyAction, signerFor } from "../src/index.ts";

const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });

const walletRoot = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const keyOutside = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2)).publicKey;

const newQueryable = () =>
  new TableQueryable(
    new Store(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(peopleFunctions),
  );

const hostOf = (queryable: Queryable) => new ActionHost(queryable, () => 0);

const readingOf = (queryable: Queryable): Promise<Reading> => hostOf(queryable).reading();

const hold = (queryable: Queryable, { object }: SignedIdentity) => queryable.store.commit({ roots: [object], at: 0 });

async function generateKey(queryable: Queryable) {
  const request = encodeObject(generateKeyAction.requestSchema, { scheme: ed25519.name });
  const { result } = await hostOf(queryable).perform(generateKeyAction, request);
  return identityKit.keys.read(await result.readLinkedObject(result.data.key.link));
}

async function generateSigner(queryable: Queryable) {
  const key = await generateKey(queryable);
  const signer = await signerFor(key.link, await readingOf(queryable));
  if (signer === undefined) throw new Error(`the store records no Secret Key of ${key.link}, which was just generated`);
  return signer;
}

describe("the actor for a signed identity", () => {
  it("signs as that identity, by its root when the snapshot of the reading records the Secret Key of it", async () => {
    const queryable = newQueryable();
    const root = await generateSigner(queryable);
    const agent = await generateKey(queryable);
    const signedIdentity = await publish(root, { agents: [agent], at: 0 });
    await hold(queryable, signedIdentity);

    const reading = await readingOf(queryable);
    const actor = await actorFor(signedIdentity.object, reading);
    expect(actor.identifier).toBe(signedIdentity.identity.identifier);
    const signature = await actor.sign(note, reading);
    expect(signature.signedIdentity.link).toBe(signedIdentity.link);
    expect(signature.key.link).toBe(signedIdentity.identity.root.link);
    expect(signature.signedObject).toBe(note.link);
  });

  it("signs by the first agent listed whose Secret Key the snapshot records, when it records none of the root", async () => {
    const queryable = newQueryable();
    const [first, second] = [await generateKey(queryable), await generateKey(queryable)];
    const signedIdentity = await publish(walletRoot, { agents: [keyOutside, first, second], at: 0 });
    await hold(queryable, signedIdentity);

    const reading = await readingOf(queryable);
    const signature = await (await actorFor(signedIdentity.object, reading)).sign(note, reading);
    expect(isSameKey(signature.key, first)).toBe(true);
  });

  it("signs by a key of the identity version that is current, where the one given is one that it follows", async () => {
    const queryable = newQueryable();
    const [former, current] = [await generateKey(queryable), await generateKey(queryable)];
    const listing = await publish(walletRoot, { agents: [former], at: 1_000 });
    const removal = await publish(walletRoot, { prior: listing, agents: [current], at: 2_000 });
    await hold(queryable, removal);

    const reading = await readingOf(queryable);
    const signature = await (await actorFor(listing.object, reading)).sign(note, reading);
    expect(signature.signedIdentity.link).toBe(removal.link);
    expect(isSameKey(signature.key, current)).toBe(true);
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

  it("is not made for a signed identity of an identifier that the reading holds no identity version of", async () => {
    const queryable = newQueryable();
    const first = await publish(await generateSigner(queryable), { at: 1_000 });
    await expect(actorFor(first.object, await readingOf(queryable))).rejects.toThrow(
      `the reader holds no identity version of ${first.identity.identifier}`,
    );
  });

  it("is not made in a reading whose snapshot records the Secret Key of no key that the current identity version lists", async () => {
    const queryable = newQueryable();
    const former = await generateKey(queryable);
    const listing = await publish(walletRoot, { agents: [former], at: 1_000 });
    const removal = await publish(walletRoot, { prior: listing, agents: [keyOutside], at: 2_000 });
    await hold(queryable, removal);

    await expect(actorFor(listing.object, await readingOf(queryable))).rejects.toThrow(removal.link);
  });

  it("signs nothing in a later reading whose current identity version lists no key that its snapshot records", async () => {
    const queryable = newQueryable();
    const former = await generateKey(queryable);
    const listing = await publish(walletRoot, { agents: [former], at: 1_000 });
    await hold(queryable, listing);
    const actor = await actorFor(listing.object, await readingOf(queryable));

    const removal = await publish(walletRoot, { prior: listing, agents: [keyOutside], at: 2_000 });
    await hold(queryable, removal);
    await expect(actor.sign(note, await readingOf(queryable))).rejects.toThrow(removal.link);
  });

  it("chooses its key in each reading it signs in, by the identity version current there and the keys recorded there", async () => {
    const queryable = newQueryable();
    const former = await generateKey(queryable);
    const listing = await publish(walletRoot, { agents: [former], at: 1_000 });
    await hold(queryable, listing);
    const earlier = await readingOf(queryable);
    const actor = await actorFor(listing.object, earlier);
    expect(isSameKey((await actor.sign(note, earlier)).key, former)).toBe(true);

    const current = await generateKey(queryable);
    const removal = await publish(walletRoot, { prior: listing, agents: [current], at: 2_000 });
    await hold(queryable, removal);
    const later = await actor.sign(note, await readingOf(queryable));
    expect(later.signedIdentity.link).toBe(removal.link);
    expect(isSameKey(later.key, current)).toBe(true);
    expect((await actor.sign(note, earlier)).signedIdentity.link).toBe(listing.link);
  });
});
