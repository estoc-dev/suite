import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  ed25519,
  identityKit,
  type Signature,
  type SignedIdentityObject,
  type Signer,
  SoftwareSigner,
} from "@estoc/identity";
import {
  digestOf,
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  ObjectValue,
  objectFormat,
} from "@estoc/object";
import { type Actor, actorSigningWith, peopleFunctions } from "@estoc/people";
import {
  arrivalFunctions,
  FunctionTable,
  receiveBundle,
  SqliteBackend,
  Store,
  Tasks,
  writtenObjectsOf,
} from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { assert, describe, expect, it, test } from "vitest";
import {
  type Inbox,
  latestMailboxGrantFrom,
  type MailboxData,
  mailboxGrantSchema,
  mailboxGrants,
  mailboxGrantTo,
  Post,
} from "../src/index.ts";
import { actorCarrying } from "./actors.ts";
import { MemoryNetwork } from "./memory-network.ts";

// People who each keep a store and receive at a mailbox of their own. Whoever
// takes someone's messages at some mailboxes signs a grant of them to that
// someone, writes the signature to their own store and sends it to them or hands
// it over out of band, and each reads the latest grant of a series from their own
// store.

const { signatures, signedIdentities, publish } = identityKit;
const network = new MemoryNetwork();

// One clock for everyone, so that what comes in later is recorded with the greater `at`.
let now = 0;
const clock = () => ++now;

interface Person {
  readonly actor: Actor;
  readonly signedIdentity: SignedIdentityObject;
  readonly identifier: Link<unknown>;
  readonly store: Store;
  readonly tasks: Tasks;
  readonly post: Post;
  readonly inbox: Inbox;
  collect(): Promise<unknown>;
}

const signerOf = (fill: number) => SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(fill));

async function person(fill: number, backend = new SqliteBackend(nodeDatabases())): Promise<Person> {
  const signer = signerOf(fill);
  const signedIdentity = await publish(signer, { at: 0 });
  const store = new Store(backend, new FunctionTable([...arrivalFunctions, ...peopleFunctions]));
  await store.write({ roots: [signedIdentity.link], blobs: signedIdentity.blobs });
  await store.record(writtenObjectsOf([signedIdentity.link], 0));
  const actor = actorSigningWith(signer, signedIdentity.identity.identifier);
  const tasks = new Tasks(store, clock);
  const post = new Post(tasks, { transports: [network.transport] });
  const queue = network.queue();
  const inbox = await post.openInbox(() => queue.transport);
  const collect = () => inbox.collect(queue.pickup(inbox.mailbox));
  const { identifier } = actor;
  return { actor, signedIdentity, identifier, store, tasks, post, inbox, collect };
}

// The agent signs by `identityVersion` whatever the store holds, as a device its root removed still can.
const personSigningAs = (someone: Person, agent: Signer, identityVersion: SignedIdentityObject): Person => ({
  ...someone,
  actor: actorCarrying(agent, identityVersion),
  signedIdentity: identityVersion,
  identifier: identityVersion.identity.identifier,
});

// A mailbox at a queue of its own, which no one receives at, in `person`'s store.
async function writeMailboxIn({ store }: Person): Promise<Link<EncodedObject<MailboxData>>> {
  const mailbox = network.queue().mailbox(new Uint8Array(32).fill(7));
  await store.write({ roots: [mailbox.link], blobs: [...mailbox.blobs()] });
  return mailbox.link;
}

// The blobs a store that holds the mailboxes of `grant` takes to write it, to `to`, beside those of a signature over it.
const blobsOf = (grant: EncodedObject, to: Person) => [
  grant.bytes,
  ...mailboxGrantSchema.blobs,
  ...to.signedIdentity.blobs,
];

const signedBy = ({ actor, tasks }: Person, object: { readonly link: Link<unknown> }) =>
  tasks.run((task) => actor.sign(object, task));

async function give(from: Person, to: Person, mailboxes: Link<EncodedObject<MailboxData>>[], at: number) {
  const grant = mailboxGrantTo(to.signedIdentity, mailboxes, at);
  const signature = await signedBy(from, grant);
  await from.store.write({ roots: [signature.link], blobs: [...signature.blobs, ...blobsOf(grant, to)] });
  return signature;
}

async function handOver(from: Person, to: Person, root: Link<unknown>) {
  const bundle = decodeBundle(encodeBundle(root, (await from.store.closure(root)).values()));
  await to.tasks.run((task) => receiveBundle(bundle, task));
}

const seeIdentityVersion = (someone: Person, identityVersion: SignedIdentityObject) =>
  someone.tasks.run((task) =>
    receiveBundle(decodeBundle(encodeBundle(identityVersion.link, identityVersion.blobs)), task),
  );

async function send(from: Person, to: Person, root: Link<unknown>) {
  await handOver(to, from, to.inbox.mailbox);
  await (await from.post.outbox(to.inbox.mailbox)).send(root);
  await to.collect();
}

const grantFrom = ({ tasks }: Person, from: Person, to: Person) =>
  tasks.run((task) => latestMailboxGrantFrom(from.identifier, to.identifier, task));

describe("the index of mailbox grants", () => {
  const grantsIn = async (store: Store) => {
    const data = [];
    for await (const row of mailboxGrants.boundTo(await store.snapshot())) data.push(row.data);
    return data;
  };

  it("gives the row of each grant of one person, with whom it is to and its at", async () => {
    const [alice, bob, carol] = [await person(1), await person(2), await person(3)];
    const second = await give(alice, bob, [], 3_000);
    const toCarol = await give(alice, carol, [alice.inbox.mailbox], 1_000);
    const first = await give(alice, bob, [alice.inbox.mailbox], 2_000);

    const rowOf = (to: Person, at: number, signature: Signature) => ({
      from: new LinkValue(alice.identifier),
      to: new LinkValue(to.identifier),
      at,
      signature: new LinkValue(signature.link),
    });
    const data = await grantsIn(alice.store);
    expect(data).toHaveLength(3);
    expect(data).toEqual(
      expect.arrayContaining([rowOf(bob, 2_000, first), rowOf(bob, 3_000, second), rowOf(carol, 1_000, toCarol)]),
    );
  });

  it("gives no row of an object signed that names the schema of a grant and does not fit it", async () => {
    const [alice, bob, mallory] = await Promise.all([person(1), person(2), person(4)]);
    const signature = await give(alice, bob, [alice.inbox.mailbox], 1_000);
    await send(alice, bob, signature.link);

    const misfit = objectFormat.encode(
      new ObjectValue(mailboxGrantSchema.link, { to: new LinkValue(bob.signedIdentity.link), at: 2_000 }),
    );
    const misfitSignature = await signedBy(mallory, { link: linkOf(misfit) });
    const blobs = [...misfitSignature.blobs, misfit, ...mailboxGrantSchema.blobs, ...bob.signedIdentity.blobs];
    await bob.tasks.run((task) => receiveBundle(decodeBundle(encodeBundle(misfitSignature.link, blobs)), task));

    const data = await grantsIn(bob.store);
    expect(data.map((row) => row.signature.link)).toEqual([signature.link]);
  });

  it("gives no row of a grant to what is not a Signed Identity", async () => {
    const alice = await person(1);
    const grant = encodeObject(mailboxGrantSchema, {
      to: new LinkValue(alice.inbox.mailbox),
      mailboxes: [],
      at: 1_000,
    });
    const signature = await signedBy(alice, grant);
    const blobs = [...signature.blobs, grant.bytes, ...mailboxGrantSchema.blobs];
    await alice.store.write({ roots: [signature.link], blobs });

    expect(await grantsIn(alice.store)).toEqual([]);
  });

  it("gives no row of a grant to a Signed Identity that another key signed", async () => {
    const [alice, bob] = await Promise.all([person(1), person(2)]);
    const { identity } = bob.signedIdentity;
    const forgedBytes = objectFormat.encode(
      new ObjectValue(signedIdentities.schema.link, {
        identity: new LinkValue(identity.link),
        signature: await signerOf(9).sign(digestOf(identity.link)),
      }),
    );
    const grant = encodeObject(mailboxGrantSchema, {
      to: new LinkValue(linkOf(forgedBytes)),
      mailboxes: [],
      at: 1_000,
    });
    const signature = await signedBy(alice, grant);
    const blobs = [
      ...signature.blobs,
      grant.bytes,
      ...mailboxGrantSchema.blobs,
      forgedBytes,
      ...bob.signedIdentity.blobs,
    ];
    await alice.store.write({ roots: [signature.link], blobs });

    expect(await grantsIn(alice.store)).toEqual([]);
  });

  it("keeps the row of a grant by a key that an identity version that comes in after it takes out", async () => {
    const [alice, bob] = await Promise.all([person(1), person(2)]);
    const former = personSigningAs(alice, formerAgent, listingIdentityVersion);
    const signature = await give(former, bob, [former.inbox.mailbox], 2_000);
    await handOver(former, bob, signature.link);
    await seeIdentityVersion(bob, removalIdentityVersion);

    expect((await grantsIn(bob.store)).map((row) => row.signature.link)).toEqual([signature.link]);
  });

  it("gives no row of a grant that comes in after an identity version that takes its key out, and loses rows as a crisis comes in", async () => {
    const [alice, bob] = await Promise.all([person(1), person(2)]);
    const [former, current] = [
      personSigningAs(alice, formerAgent, listingIdentityVersion),
      personSigningAs(alice, currentAgent, removalIdentityVersion),
    ];
    await seeIdentityVersion(bob, removalIdentityVersion);
    const byFormer = await give(former, bob, [former.inbox.mailbox], 2_000);
    await handOver(former, bob, byFormer.link);
    const byCurrent = await give(current, bob, [current.inbox.mailbox], 1_000);
    await handOver(current, bob, byCurrent.link);
    expect((await grantsIn(bob.store)).map((row) => row.signature.link)).toEqual([byCurrent.link]);

    await seeIdentityVersion(bob, await publish(wallet, { prior: removalIdentityVersion, isCrisis: true, at: 6_000 }));
    expect(await grantsIn(bob.store)).toEqual([]);
    expect(mailboxGrants.isMonotone).toBe(false);
  });
});

describe("the latest grant of one person to another", () => {
  it("is the one with the greatest at, whatever order they were written in", async () => {
    const [alice, bob] = await Promise.all([person(1), person(2)]);
    const [first, second, third] = [
      await writeMailboxIn(alice),
      await writeMailboxIn(alice),
      await writeMailboxIn(alice),
    ];
    const latest = await give(alice, bob, [second, third], 2_000);
    await give(alice, bob, [first], 1_000);
    await give(alice, bob, [third], 1_500);

    const grant = await grantFrom(alice, alice, bob);
    assert.exists(grant);
    expect(grant.signature.link).toBe(latest.link);
    expect(grant.object.data.mailboxes).toEqual([new LinkValue(second), new LinkValue(third)]);
    expect(grant.to.link).toBe(bob.signedIdentity.link);
  });

  it("is, of two at one at, the one whose signature has the greater link", async () => {
    const [alice, bob] = await Promise.all([person(1), person(2)]);
    const givenSignatures = [
      await give(alice, bob, [await writeMailboxIn(alice)], 1_000),
      await give(alice, bob, [], 1_000),
    ];
    const greaterLink = givenSignatures.map(({ link }) => link).sort()[1];
    expect((await grantFrom(alice, alice, bob))?.signature.link).toBe(greaterLink);
  });

  it("names no mailboxes once the signer no longer takes their messages", async () => {
    const [alice, bob] = await Promise.all([person(1), person(2)]);
    await give(alice, bob, [alice.inbox.mailbox], 1_000);
    await give(alice, bob, [], 2_000);
    expect((await grantFrom(alice, alice, bob))?.object.data.mailboxes).toEqual([]);
  });

  it("reads the same from the bundle it came in as from what its signer wrote", async () => {
    const [alice, bob] = await Promise.all([person(1), person(2)]);
    const signature = await give(alice, bob, [alice.inbox.mailbox], 1_000);
    expect(await grantFrom(bob, alice, bob)).toBeUndefined();
    await send(alice, bob, signature.link);

    const [givenGrant, receivedGrant] = [await grantFrom(alice, alice, bob), await grantFrom(bob, alice, bob)];
    assert.exists(receivedGrant);
    expect(receivedGrant.signature.link).toBe(signature.link);
    expect(receivedGrant.object.link).toBe(givenGrant?.object.link);
    expect(receivedGrant.object.data.mailboxes).toEqual([new LinkValue(alice.inbox.mailbox)]);
  });

  it("reads the same from what was handed over out of band as from what its signer wrote", async () => {
    const [alice, bob] = await Promise.all([person(1), person(2)]);
    const signature = await give(alice, bob, [alice.inbox.mailbox], 1_000);
    await handOver(alice, bob, signature.link);

    const [givenGrant, receivedGrant] = [await grantFrom(alice, alice, bob), await grantFrom(bob, alice, bob)];
    assert.exists(receivedGrant);
    expect(receivedGrant.signature.link).toBe(signature.link);
    expect(receivedGrant.object.link).toBe(givenGrant?.object.link);
    expect(receivedGrant.object.data.mailboxes).toEqual([new LinkValue(alice.inbox.mailbox)]);
  });

  it("reads the same from below the root of what came in as from what its signer wrote", async () => {
    const [alice, bob] = await Promise.all([person(1), person(2)]);
    const signature = await give(alice, bob, [alice.inbox.mailbox], 1_000);
    const countersignature = await signedBy(alice, signature);
    await alice.store.write({ roots: [countersignature.link], blobs: countersignature.blobs });
    await handOver(alice, bob, countersignature.link);

    expect((await grantFrom(bob, alice, bob))?.signature.link).toBe(signature.link);
  });

  it("is the one with the greatest at, whichever way each came in", async () => {
    const [alice, bob] = await Promise.all([person(1), person(2)]);
    const mailedGrant = await give(alice, bob, [alice.inbox.mailbox], 1_000);
    const handedGrant = await give(alice, bob, [], 2_000);
    await handOver(alice, bob, handedGrant.link);
    await send(alice, bob, mailedGrant.link);
    expect((await grantFrom(bob, alice, bob))?.signature.link).toBe(handedGrant.link);

    const laterGrant = await give(alice, bob, [alice.inbox.mailbox], 3_000);
    await send(alice, bob, laterGrant.link);
    expect((await grantFrom(bob, alice, bob))?.signature.link).toBe(laterGrant.link);
  });

  it("is not one that the signer gave someone else, which was passed on", async () => {
    const [alice, bob, carol] = await Promise.all([person(1), person(2), person(3)]);
    const toBob = await give(alice, bob, [alice.inbox.mailbox], 1_000);
    const toCarol = await give(alice, carol, [alice.inbox.mailbox], 2_000);
    await send(alice, bob, toBob.link);
    await send(alice, carol, toCarol.link);
    await send(carol, bob, toCarol.link);

    expect((await grantFrom(bob, alice, bob))?.signature.link).toBe(toBob.link);
    expect((await grantFrom(bob, alice, carol))?.signature.link).toBe(toCarol.link);
  });

  it("is not one that came in with a signature that does not verify", async () => {
    const [alice, bob, mallory] = await Promise.all([person(1), person(2), person(4)]);
    const signature = await give(alice, bob, [alice.inbox.mailbox], 1_000);
    await send(alice, bob, signature.link);

    // Mallory has seen Alice's signed identity and a signature of hers, and
    // puts them over a later grant of a mailbox Mallory receives at.
    const grant = mailboxGrantTo(bob.signedIdentity, [mallory.inbox.mailbox], 2_000);
    const forgedSignature = encodeObject(signatures.schema, {
      signedIdentity: new LinkValue(signature.signedIdentity.link),
      object: new LinkValue(grant.link as Link<never>),
      signature: signature.signature,
    });
    await mallory.store.write({
      roots: [forgedSignature.link],
      blobs: [
        forgedSignature.bytes,
        ...signatures.schema.blobs,
        ...signature.signedIdentity.blobs,
        ...blobsOf(grant, bob),
      ],
    });
    await send(mallory, bob, forgedSignature.link);

    expect((await grantFrom(bob, alice, bob))?.signature.link).toBe(signature.link);
  });
});

// A wallet lists one agent at 1_000, and at 5_000 lists another in its place.
const wallet = signerOf(11);
const [formerAgent, currentAgent] = [signerOf(12), signerOf(13)];
const listingIdentityVersion = await publish(wallet, { agents: [formerAgent.key], at: 1_000 });
const removalIdentityVersion = await publish(wallet, {
  prior: listingIdentityVersion,
  agents: [currentAgent.key],
  at: 5_000,
});

describe("a grant by an agent that a later identity version does not list", () => {
  const twoPeople = async () => {
    const [alice, bob] = await Promise.all([person(1), person(2)]);
    return {
      former: personSigningAs(alice, formerAgent, listingIdentityVersion),
      current: personSigningAs(alice, currentAgent, removalIdentityVersion),
      bob,
    };
  };

  it("is still honored once the reader sees that identity version, as it came in before", async () => {
    const { former, bob } = await twoPeople();
    const signature = await give(former, bob, [former.inbox.mailbox], 2_000);
    await handOver(former, bob, signature.link);
    expect((await grantFrom(bob, former, bob))?.signature.link).toBe(signature.link);

    await seeIdentityVersion(bob, removalIdentityVersion);
    expect((await grantFrom(bob, former, bob))?.signature.link).toBe(signature.link);
  });

  it("is not honored when it comes in after the reader saw that identity version", async () => {
    const { former, bob } = await twoPeople();
    await seeIdentityVersion(bob, removalIdentityVersion);
    const signature = await give(former, bob, [former.inbox.mailbox], 2_000);
    await handOver(former, bob, signature.link);

    expect(await grantFrom(bob, former, bob)).toBeUndefined();
  });

  it("is not honored when it comes in after that identity version came in below the root of a bundle", async () => {
    const { former, current, bob } = await twoPeople();
    const carol = await person(3);
    // Carol's grant is to that identity version, and only her signature is at the root.
    const toWallet = await give(carol, current, [carol.inbox.mailbox], 6_000);
    await handOver(carol, bob, toWallet.link);

    const signature = await give(former, bob, [former.inbox.mailbox], 2_000);
    await handOver(former, bob, signature.link);
    expect(await grantFrom(bob, former, bob)).toBeUndefined();
  });

  it("is honored when that identity version came in before it without the signature of its root", async () => {
    const { former, bob } = await twoPeople();
    const forgedIdentityVersion = encodeObject(signedIdentities.schema, {
      identity: new LinkValue(removalIdentityVersion.identity.link),
      signature: new Uint8Array(64),
    });
    const blobs = removalIdentityVersion.blobs.filter((blob) => linkOf(blob) !== removalIdentityVersion.link);
    await bob.tasks.run((task) =>
      receiveBundle(
        decodeBundle(encodeBundle(forgedIdentityVersion.link, [forgedIdentityVersion.bytes, ...blobs])),
        task,
      ),
    );
    expect(await bob.store.get(forgedIdentityVersion.link)).toEqual(forgedIdentityVersion.bytes);

    const signature = await give(former, bob, [former.inbox.mailbox], 2_000);
    await handOver(former, bob, signature.link);
    expect((await grantFrom(bob, former, bob))?.signature.link).toBe(signature.link);
  });

  it("gives way, when it came in after that identity version, to one by a key that the current identity version lists, whatever its at", async () => {
    const { former, current, bob } = await twoPeople();
    const newGrant = await give(current, bob, [current.inbox.mailbox], 6_000);
    await handOver(current, bob, newGrant.link);
    const oldGrant = await give(former, bob, [former.inbox.mailbox], 9_000_000);
    await handOver(former, bob, oldGrant.link);
    expect((await grantFrom(bob, former, bob))?.signature.link).toBe(newGrant.link);
  });

  it("stays the latest once that identity version comes in, over an older one by a key that it still lists", async () => {
    const [alice, bob] = await Promise.all([person(1), person(2)]);
    const identityVersion = await publish(wallet, {
      prior: listingIdentityVersion,
      agents: [formerAgent.key, currentAgent.key],
      at: 3_000,
    });
    const [former, current] = [
      personSigningAs(alice, formerAgent, identityVersion),
      personSigningAs(alice, currentAgent, identityVersion),
    ];
    const older = await give(current, bob, [current.inbox.mailbox], 3_000);
    const newer = await give(former, bob, [], 4_000);
    await handOver(alice, bob, older.link);
    await handOver(alice, bob, newer.link);
    expect((await grantFrom(bob, former, bob))?.signature.link).toBe(newer.link);

    await seeIdentityVersion(bob, removalIdentityVersion);
    expect((await grantFrom(bob, former, bob))?.signature.link).toBe(newer.link);
  });

  it("is not honored when it came in after that identity version, even once a later one lists its agent again", async () => {
    const { former, bob } = await twoPeople();
    await seeIdentityVersion(bob, removalIdentityVersion);
    const signature = await give(former, bob, [former.inbox.mailbox], 6_000);
    await handOver(former, bob, signature.link);
    expect(await grantFrom(bob, former, bob)).toBeUndefined();

    await seeIdentityVersion(
      bob,
      await publish(wallet, { prior: removalIdentityVersion, agents: [formerAgent.key], at: 9_000 }),
    );
    expect(await grantFrom(bob, former, bob)).toBeUndefined();
  });

  it("is not honored once the reader sees a crisis that does not follow the identity version it carries", async () => {
    const { former, bob } = await twoPeople();
    const signature = await give(former, bob, [former.inbox.mailbox], 2_000);
    await handOver(former, bob, signature.link);

    await seeIdentityVersion(
      bob,
      await publish(wallet, { prior: listingIdentityVersion, agents: [formerAgent.key], isCrisis: true, at: 3_000 }),
    );
    expect(await grantFrom(bob, former, bob)).toBeUndefined();
  });

  it("reads alike from a store made again on the same backend", async () => {
    const backend = new SqliteBackend(nodeDatabases());
    const [alice, bob] = await Promise.all([person(1), person(2, backend)]);
    const [former, current] = [
      personSigningAs(alice, formerAgent, listingIdentityVersion),
      personSigningAs(alice, currentAgent, removalIdentityVersion),
    ];
    const before = await give(former, bob, [former.inbox.mailbox], 2_000);
    await handOver(former, bob, before.link);
    await seeIdentityVersion(bob, removalIdentityVersion);
    await handOver(former, bob, (await give(former, bob, [], 9_000)).link);
    const latest = await grantFrom(bob, current, bob);

    const store = new Store(backend, new FunctionTable([...arrivalFunctions, ...peopleFunctions]));
    const again = { ...bob, store, tasks: new Tasks(store, clock) };
    expect(latest?.signature.link).toBe(before.link);
    expect((await grantFrom(again, current, bob))?.signature.link).toBe(before.link);
  });
});

test("the latest grant fails to read while the store fails to give a grant that came in, and reads once the store gives it", async () => {
  let failingLink: Link<unknown> | undefined;
  const diskError = new Error("the disk fails to read");
  const backend = new (class extends SqliteBackend {
    override get(link: Link<unknown>): Promise<Uint8Array | undefined> {
      return link === failingLink ? Promise.reject(diskError) : super.get(link);
    }
  })(nodeDatabases());
  const [alice, bob] = await Promise.all([person(1), person(2, backend)]);
  const first = await give(alice, bob, [alice.inbox.mailbox], 1_000);
  await send(alice, bob, first.link);
  expect((await grantFrom(bob, alice, bob))?.signature.link).toBe(first.link);
  const withdrawal = await give(alice, bob, [], 2_000);
  await send(alice, bob, withdrawal.link);

  failingLink = withdrawal.link;
  await expect(grantFrom(bob, alice, bob)).rejects.toBe(diskError);
  failingLink = undefined;
  expect((await grantFrom(bob, alice, bob))?.signature.link).toBe(withdrawal.link);
});
