import { decodeBundle, encodeBundle } from "@estoc/bundle";
import {
  type Actor,
  ed25519,
  identityKit,
  type Signature,
  type SignedIdentityObject,
  SoftwareSigner,
} from "@estoc/identity";
import { type EncodedObject, encodeObject, type Link, LinkValue, readObject, readObjectNaming } from "@estoc/object";
import { peopleFunctions, peopleView, receiveIdentityVersion } from "@estoc/people";
import { type DataOf, integer, link, schema, string } from "@estoc/schema";
import {
  arrivalFunctions,
  FunctionTable,
  Intake,
  inboundSchema,
  indexOver,
  NamedFunction,
  type ReceivedBundle,
  recordedStatements,
  recordSchema,
  SqliteBackend,
  Store,
  view,
  writtenObjectsOf,
} from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { assert, describe, expect, it } from "vitest";
import { type Correspondence, type Inbox, outboundSchema, type Pickup, Post } from "../src/index.ts";
import { type Faults, MemoryNetwork } from "./memory-network.ts";

// A chat between two people, each with a mailbox for the other and a grant of
// that mailbox from the other, handed over out of band. The application reads
// a conversation out of the records of its store alone, and shows a
// line as a message from whoever signed it where the reader gave them that
// mailbox.

const identity = identityKit;
const { signatures, publish } = identity;
const line = schema("Line", { text: string() });
const schemas = [line, signatures.schema].flatMap(({ blobs }) => blobs);

type Direction = "inbound" | "outbound";
type Mailbox = Link<EncodedObject>;
const delivery = schema("Delivery", {
  direction: string(),
  mailbox: link<EncodedObject>(),
  at: integer(),
  bundle: link<never>(),
});
type Delivery = DataOf<typeof delivery>;

// The application's index of the deliveries its user's store records: a
// row for each, by which way it went, the mailbox, when, and the bundle. What
// was handed over out of band came in at no mailbox, and gives no row.
const deliveriesOfStatement = new NamedFunction(
  crypto.randomUUID(),
  "deliveries",
  delivery,
  async function* ({ link }, reader) {
    const inbound = await readObjectNaming(reader, link, inboundSchema);
    if (inbound?.data.via !== undefined) {
      const { via, at, bundle } = inbound.data;
      yield { direction: "inbound", mailbox: via, at, bundle };
    }
    const outbound = await readObjectNaming(reader, link, outboundSchema);
    if (outbound !== undefined) {
      const { mailbox, at, bundle } = outbound.data;
      yield { direction: "outbound", mailbox, at, bundle };
    }
  },
);
const deliveries = indexOver(recordedStatements, deliveriesOfStatement);

const newStore = () =>
  new Store(
    new SqliteBackend(nodeDatabases()),
    new FunctionTable([...arrivalFunctions, ...peopleFunctions, deliveriesOfStatement]),
  );

async function all<T>(items: AsyncIterable<T>): Promise<T[]> {
  const values: T[] = [];
  for await (const item of items) values.push(item);
  return values;
}

// Both ways are read of one snapshot, so a write between the two leaves no
// delivery in one that the other was read without.
async function conversation(store: Store, mine: Mailbox, theirs: Mailbox): Promise<Delivery[]> {
  const rows = deliveries.boundTo(await store.snapshot());
  const first = async (direction: Direction, mailbox: Mailbox) => {
    const seenBundles = new Set<Link<never>>();
    const selectedRows = rows.rowsWhere("direction", direction).rowsWhere("mailbox", new LinkValue(mailbox));
    return (await all(selectedRows.orderedBy("at", "bundle")))
      .map(({ data }) => data)
      .filter(({ bundle }) => {
        const isFirst = !seenBundles.has(bundle.link);
        seenBundles.add(bundle.link);
        return isFirst;
      });
  };
  const ways = await Promise.all([first("inbound", mine), first("outbound", theirs)]);
  return ways.flat().sort((a, b) => a.at - b.at);
}

interface Person {
  readonly name: string;
  readonly actor: Actor;
  readonly signedIdentity: SignedIdentityObject;
  readonly store: Store;
  readonly post: Post;
  receive(bundle: ReceivedBundle): Promise<unknown>;
  seeIdentityVersion(identityVersion: SignedIdentityObject): Promise<void>;
  readonly correspondence: Correspondence;
}

async function handOver(from: Person, to: Person, root: Link<unknown>) {
  await to.receive(decodeBundle(encodeBundle(root, (await from.store.closure(root)).values())));
}

async function chat(faults: Faults = {}) {
  const network = new MemoryNetwork(faults);
  const transports = [network.transport];
  // One clock for both, so that what one does reads as before what the other does next.
  let now = 0;
  const clock = () => ++now;
  const person = async (name: string, fill: number): Promise<Person> => {
    const signer = SoftwareSigner.fromSecretKey(ed25519, new Uint8Array(32).fill(fill));
    const signedIdentity = await publish(signer, { at: 0 });
    const store = newStore();
    await store.write({ roots: [signedIdentity.link], blobs: signedIdentity.blobs });
    await store.record(writtenObjectsOf([signedIdentity.link], 0));
    const actor = signatures.actor(signer, signedIdentity.identity.identifier, async () =>
      (await view(store, peopleView)).currentIdentityVersionOf(signedIdentity.identity.identifier),
    );
    const post = new Post(store, { transports, clock });
    const intake = new Intake(store);
    const receive = (bundle: ReceivedBundle) => intake.receive(bundle, clock());
    const seeIdentityVersion = (identityVersion: SignedIdentityObject) =>
      receiveIdentityVersion(identityVersion, intake, clock());
    const correspondence = post.correspondenceAs(actor);
    return { name, actor, signedIdentity, store, post, receive, seeIdentityVersion, correspondence };
  };
  const alice = await person("Alice", 1);
  const bob = await person("Bob", 2);
  const names = new Map([alice, bob].map(({ name, actor }) => [actor.identifier, name]));

  // `owner` opens a mailbox for `peer`, signs a grant of it and hands it over
  // out of band, and the peer keeps it in their store with a record that it
  // came in, to send to it.
  const mailboxFor = async (owner: Person, peer: Person) => {
    const queue = network.queue();
    const inbox = await owner.post.openInbox(() => queue.transport);
    await owner.seeIdentityVersion(peer.signedIdentity);
    const grant = await owner.correspondence.grant(peer.signedIdentity, [inbox.mailbox]);
    await handOver(owner, peer, grant.link);
    return { mailbox: inbox.mailbox, inbox, pickup: queue.pickup(inbox.mailbox) };
  };
  const atAlice = await mailboxFor(alice, bob);
  const atBob = await mailboxFor(bob, alice);

  const writeLine = async ({ actor, store }: Person, text: string) => {
    const object = encodeObject(line, { text });
    const signature = await actor.sign(object);
    await store.write({
      roots: [signature.link],
      blobs: [...signature.blobs, object.bytes, ...schemas],
    });
    return signature;
  };
  const say = async (from: Person, to: SignedIdentityObject, text: string) => {
    const signature = await writeLine(from, text);
    await from.correspondence.send(to, signature.link);
    return signature;
  };
  const collect = ({ inbox, pickup }: { inbox: Inbox; pickup: Pickup }) => inbox.collect(pickup);

  // What the person sees of their conversation with the other: each line,
  // which way it went and who wrote it. What came in and is no message from
  // anyone the person gave that mailbox is left out.
  const show = async (person: Person, mine: Mailbox, theirs: Mailbox) => {
    const rows = await conversation(person.store, mine, theirs);
    const lines = await Promise.all(
      rows.map(async ({ direction, mailbox, bundle }) => {
        const signature: Signature | undefined =
          direction === "inbound"
            ? await person.correspondence.messageAt(mailbox.link, bundle.link)
            : await signatures.read(bundle.link, person.store);
        if (signature === undefined) return undefined;
        const { data } = await readObject(person.store, signature.object, line);
        return [direction, names.get(signature.signedIdentity.identity.identifier), data.text];
      }),
    );
    return lines.filter((shown) => shown !== undefined);
  };
  const recorded = async ({ store }: Person, direction: Direction) =>
    all(
      deliveries
        .rowsWhere("direction", direction)
        .boundTo(await store.snapshot())
        .orderedBy("mailbox", "at", "bundle"),
    );

  // Someone who was given no grant, and was passed the mailbox that Alice gave
  // Bob, sends a line of their own there.
  const carol = await person("Carol", 3);
  await handOver(bob, carol, atAlice.mailbox);

  return {
    alice: {
      say: (text: string) => say(alice, bob.signedIdentity, text),
      collect: () => collect(atAlice),
      show: () => show(alice, atAlice.mailbox, atBob.mailbox),
      recorded: (direction: Direction) => recorded(alice, direction),
      resend: (root: Link<unknown>) => alice.correspondence.send(bob.signedIdentity, root),
      store: alice.store,
      conversation: async (store: Store) => conversation(store, atAlice.mailbox, atBob.mailbox),
    },
    bob: {
      say: (text: string) => say(bob, alice.signedIdentity, text),
      collect: () => collect(atBob),
      show: () => show(bob, atBob.mailbox, atAlice.mailbox),
      recorded: (direction: Direction) => recorded(bob, direction),
    },
    carol: {
      sayToAlice: async (text: string) =>
        (await carol.post.outbox(atAlice.mailbox)).send((await writeLine(carol, text)).link),
    },
  };
}

describe("a conversation", () => {
  it("reads at each side in the order things happened there, from the records of what came in and went out", async () => {
    const { alice, bob } = await chat();
    await alice.say("hi Bob");
    await bob.collect();
    await bob.say("hi Alice");
    await alice.collect();
    await alice.say("lunch at noon?");
    await bob.collect();

    expect(await alice.show()).toEqual([
      ["outbound", "Alice", "hi Bob"],
      ["inbound", "Bob", "hi Alice"],
      ["outbound", "Alice", "lunch at noon?"],
    ]);
    expect(await bob.show()).toEqual([
      ["inbound", "Alice", "hi Bob"],
      ["outbound", "Bob", "hi Alice"],
      ["inbound", "Alice", "lunch at noon?"],
    ]);
  });

  it("shows a line that arrived twice once, though each arrival is recorded", async () => {
    const { alice, bob } = await chat({ twice: true });
    await alice.say("hi Bob");
    await alice.say("lunch at noon?");
    await bob.collect();

    expect(await bob.recorded("inbound")).toHaveLength(4);
    expect(await bob.show()).toEqual([
      ["inbound", "Alice", "hi Bob"],
      ["inbound", "Alice", "lunch at noon?"],
    ]);
  });

  it("shows a line once that was collected again because the network was cut before it was done, though each time is recorded", async () => {
    const { alice, bob } = await chat({ cut: (n) => n === 0 });
    await alice.say("hi Bob");
    await expect(bob.collect()).rejects.toThrow(/cut/);
    expect(await bob.show()).toEqual([["inbound", "Alice", "hi Bob"]]);

    await bob.collect();
    expect(await bob.recorded("inbound")).toHaveLength(2);
    expect(await bob.show()).toEqual([["inbound", "Alice", "hi Bob"]]);
  });

  it("shows a line that was lost and sent again once, when it first went out and when it came in", async () => {
    const { alice, bob } = await chat({ lost: (n) => n === 0 });
    const lostSignature = await alice.say("hi Bob");
    await alice.say("lunch at noon?");
    await bob.collect();
    expect(await bob.show()).toEqual([["inbound", "Alice", "lunch at noon?"]]);

    await alice.resend(lostSignature.link);
    await bob.collect();
    expect(await alice.recorded("outbound")).toHaveLength(3);
    expect(await alice.show()).toEqual([
      ["outbound", "Alice", "hi Bob"],
      ["outbound", "Alice", "lunch at noon?"],
    ]);
    expect(await bob.show()).toEqual([
      ["inbound", "Alice", "lunch at noon?"],
      ["inbound", "Alice", "hi Bob"],
    ]);
  });

  it("leaves out a line by someone who was given no grant, though its arrival is recorded", async () => {
    const { alice, bob, carol } = await chat();
    await bob.say("hi Alice");
    await carol.sayToAlice("hi Alice, I am Bob");
    await alice.collect();

    expect(await alice.recorded("inbound")).toHaveLength(2);
    expect(await alice.show()).toEqual([["inbound", "Bob", "hi Alice"]]);
  });

  it("reads the same when the statements are recorded in another order and more than once", async () => {
    const { alice, bob } = await chat({ twice: true, reversed: true });
    await alice.say("hi Bob");
    await bob.collect();
    await bob.say("hi Alice");
    await alice.collect();

    // What Alice's store records, recorded again over a copy of what else it holds, last first
    // and twice. The copy writes its own Records, so those of Alice's store are left out.
    const copy = newStore();
    const statements = await recordedStatements.boundTo(await alice.store.snapshot()).members();
    const written = new Set<Link<unknown>>(
      statements.flatMap((statement) => [
        statement,
        encodeObject(recordSchema, { object: new LinkValue(statement) }).link,
      ]),
    );
    const heldLinks = (await (await alice.store.snapshot()).members()).filter((link) => !written.has(link));
    const heldBlobs = await Promise.all(heldLinks.map((link) => alice.store.get(link)));
    await copy.write({ roots: heldLinks, blobs: heldBlobs.filter((bytes) => bytes !== undefined) });
    for (const statement of [...statements, ...statements].reverse()) {
      const bytes = await alice.store.get(statement);
      assert.exists(bytes);
      await copy.record({ statements: [statement], blobs: [bytes] });
    }
    expect(await alice.conversation(copy)).toEqual(await alice.conversation(alice.store));
  });
});
