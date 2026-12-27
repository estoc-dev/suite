import { ed25519, isSameKey, type SignedIdentity, SoftwareSigner } from "@estoc/identity";
import { AbsentBlob, encodeObject } from "@estoc/object";
import { peopleFunctions } from "@estoc/people";
import { FunctionTable, type Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { type Reading, Tasks } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { publish } from "../../identity/test/fixtures.ts";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import { actorFor, GenerateKeyTask, signerFor } from "../src/index.ts";

const note = encodeObject(schema("Note", { text: string() }), { text: "hello" });

const walletRoot = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(1));
const keyOutside = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(2)).publicKey;

const newQueryable = () =>
  new TableQueryable(
    newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(peopleFunctions),
  );

const tasksOf = (queryable: Queryable) => new Tasks(queryable, () => 0);

const readingOf = (queryable: Queryable): Promise<Reading> => tasksOf(queryable).reading();

const hold = (queryable: Queryable, { object }: SignedIdentity) =>
  wrappedStoreOf(queryable.store).commit({ roots: [object] });

const generateKey = (queryable: Queryable) => tasksOf(queryable).run(new GenerateKeyTask(ed25519));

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
    const actor = await actorFor(signedIdentity.link, reading);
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
    const signature = await (await actorFor(signedIdentity.link, reading)).sign(note, reading);
    expect(isSameKey(signature.key, first)).toBe(true);
  });

  it("signs by a key of the identity version that is current, where the one given is one that it follows", async () => {
    const queryable = newQueryable();
    const [former, current] = [await generateKey(queryable), await generateKey(queryable)];
    const listing = await publish(walletRoot, { agents: [former], at: 1_000 });
    const removal = await publish(walletRoot, { prior: listing, agents: [current], at: 2_000 });
    await hold(queryable, removal);

    const reading = await readingOf(queryable);
    const signature = await (await actorFor(listing.link, reading)).sign(note, reading);
    expect(signature.signedIdentity.link).toBe(removal.link);
    expect(isSameKey(signature.key, current)).toBe(true);
  });

  it("is not made for a signed identity that the snapshot of the reading does not hold, whatever a later reading has read", async () => {
    const queryable = newQueryable();
    const root = await generateSigner(queryable);
    const first = await publish(root, { at: 1_000 });
    await hold(queryable, first);
    const earlier = await readingOf(queryable);
    const next = await publish(root, { prior: first, at: 2_000 });
    await hold(queryable, next);

    await expect(actorFor(next.link, earlier)).rejects.toThrow(AbsentBlob);
    expect((await actorFor(next.link, await readingOf(queryable))).identifier).toBe(first.identity.identifier);
    await expect(actorFor(next.link, earlier)).rejects.toThrow(AbsentBlob);
  });

  it("is not made in a reading whose snapshot records the Secret Key of no key that the current identity version lists", async () => {
    const queryable = newQueryable();
    const former = await generateKey(queryable);
    const listing = await publish(walletRoot, { agents: [former], at: 1_000 });
    const removal = await publish(walletRoot, { prior: listing, agents: [keyOutside], at: 2_000 });
    await hold(queryable, removal);

    await expect(actorFor(listing.link, await readingOf(queryable))).rejects.toThrow(removal.link);
  });

  it("signs nothing in a later reading whose current identity version lists no key that its snapshot records", async () => {
    const queryable = newQueryable();
    const former = await generateKey(queryable);
    const listing = await publish(walletRoot, { agents: [former], at: 1_000 });
    await hold(queryable, listing);
    const actor = await actorFor(listing.link, await readingOf(queryable));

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
    const actor = await actorFor(listing.link, earlier);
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
