import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { Closure, DataObject, encodeObject, type Link } from "@estoc/object";
import { ascending, type Query, type Queryable, QueryableSnapshot } from "@estoc/query";
import { schema, string, unixMilliseconds } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost, type Reading } from "@estoc/task";
import { describe, expect, it } from "vitest";
import {
  MailboxKey,
  mailboxSchema,
  objectsOpenedAt,
  recordedOpenedBundles,
  recordedOutbounds,
  sealedBundleSchema,
} from "../src/index.ts";
import { type Faults, MemoryNetwork } from "./memory-network.ts";
import { receiveAt, receiveBundle, receiveObject, StoredPost } from "./stored-post.ts";

const lineSchema = schema("Line", { text: string(), at: unixMilliseconds() });

type Direction = "inbound" | "outbound";
type Mailbox = Link<DataObject<typeof mailboxSchema>>;
type ShownLine = readonly [direction: Direction, text: string];

const newQueryable = () => new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());

async function readConversation(reading: Reading, mine: Mailbox, theirs: Mailbox): Promise<ShownLine[]> {
  const readLines = async (direction: Direction, objects: Query) =>
    (await reading.rowsInOrderOf(objects.rowsOf(lineSchema).orderedBy(ascending("at")))).map(({ data }) => ({
      ...data,
      direction,
    }));
  const [inbound, outbound] = await Promise.all([
    readLines("inbound", objectsOpenedAt(mine)),
    readLines("outbound", recordedOutbounds.rowsWhere("mailbox", theirs).blobsLinkedAt("bundle")),
  ]);
  return [...inbound, ...outbound].sort((a, b) => a.at - b.at).map(({ direction, text }) => [direction, text]);
}

interface Person {
  readonly queryable: Queryable;
  readonly host: ActionHost;
  readonly post: StoredPost;
}

async function handOver(from: Person, to: Person, root: Link<unknown>) {
  const bundle = decodeBundle(
    encodeBundle(
      root,
      (await Closure.readFrom(await (await from.queryable.store.readHead()).readObject(root))).blobs.values(),
    ),
  );
  await receiveBundle(to.host, bundle);
}

async function chat(faults: Faults = {}) {
  const network = new MemoryNetwork(faults);
  let now = 0;
  const clock = () => ++now;
  const person = (): Person => {
    const queryable = newQueryable();
    const host = new ActionHost(queryable, clock);
    return { queryable, host, post: new StoredPost(host, { transports: [network.transport] }) };
  };
  const alice = person();
  const bob = person();

  const mailboxFor = async (owner: Person, peer: Person) => {
    const queue = network.queue();
    const { mailbox } = await owner.post.openInbox(await MailboxKey.generate(), queue.transport);
    await handOver(owner, peer, mailbox.link);
    return { mailbox, queue };
  };
  const atAlice = await mailboxFor(alice, bob);
  const atBob = await mailboxFor(bob, alice);

  const outboxOf = async ({ queryable, post }: Person, to: Mailbox) =>
    post.outbox(new DataObject(await (await queryable.store.readHead()).readObject(to), mailboxSchema));
  const say = async (person: Person, to: Mailbox, text: string) => {
    const object = encodeObject(lineSchema, { text, at: clock() });
    await (await outboxOf(person, to)).send(object);
    return object;
  };
  const receiveWhatWaits = async ({ host }: Person, { mailbox, queue }: Awaited<ReturnType<typeof mailboxFor>>) => {
    for (const ciphertext of queue.take()) await receiveAt(host, mailbox, ciphertext);
  };

  const readHeadOf = async ({ queryable }: Person) =>
    new QueryableSnapshot(queryable, await queryable.store.readHead());

  return {
    alice: {
      say: (text: string) => say(alice, atBob.mailbox.link, text),
      receiveWhatWaits: () => receiveWhatWaits(alice, atAlice),
      takeOne: () => atAlice.queue.takeOne(),
      receive: (ciphertext: Uint8Array) => receiveAt(alice.host, atAlice.mailbox, ciphertext),
      receiveAsFile: (ciphertext: Uint8Array) =>
        receiveObject(alice.host, encodeObject(sealedBundleSchema, { mailbox: atAlice.mailbox, ciphertext })),
      reading: () => alice.host.reading(),
      show: async (reading?: Reading) =>
        readConversation(reading ?? (await alice.host.reading()), atAlice.mailbox.link, atBob.mailbox.link),
      readOutbounds: async () => (await readHeadOf(alice)).rowsInOrderOf(recordedOutbounds.orderedBy(ascending("at"))),
      resend: async (root: Link<unknown>) => {
        const snapshot = await alice.queryable.store.readHead();
        return (await outboxOf(alice, atBob.mailbox.link)).send(await snapshot.readObject(root));
      },
      queryable: alice.queryable,
    },
    bob: {
      say: (text: string) => say(bob, atAlice.mailbox.link, text),
      receiveWhatWaits: () => receiveWhatWaits(bob, atBob),
      show: async () => readConversation(await bob.host.reading(), atBob.mailbox.link, atAlice.mailbox.link),
      readOpenedBundles: async () =>
        (await readHeadOf(bob)).rowsInOrderOf(recordedOpenedBundles.orderedBy(ascending("object"))),
    },
  };
}

describe("a conversation", () => {
  it("is ordered at each side by the time on each line", async () => {
    const { alice, bob } = await chat();
    await alice.say("hi Bob");
    await bob.receiveWhatWaits();
    await bob.say("hi Alice");
    await alice.receiveWhatWaits();
    await alice.say("lunch at noon?");
    await bob.receiveWhatWaits();

    expect(await alice.show()).toEqual([
      ["outbound", "hi Bob"],
      ["inbound", "hi Alice"],
      ["outbound", "lunch at noon?"],
    ]);
    expect(await bob.show()).toEqual([
      ["inbound", "hi Bob"],
      ["outbound", "hi Alice"],
      ["inbound", "lunch at noon?"],
    ]);
  });

  it("shows a line once its Sealed Bundle is opened, ahead of a line of a later time that was opened before it", async () => {
    const { alice, bob } = await chat();
    await bob.say("hi Alice");
    const earlier = alice.takeOne();
    await bob.say("lunch at noon?");
    const later = alice.takeOne();

    await alice.receiveAsFile(earlier);
    await alice.receive(later);
    expect(await alice.show()).toEqual([["inbound", "lunch at noon?"]]);
    await alice.receive(earlier);
    expect(await alice.show()).toEqual([
      ["inbound", "hi Alice"],
      ["inbound", "lunch at noon?"],
    ]);
  });

  it("shows a line that arrived twice once, and records once that it came in", async () => {
    const { alice, bob } = await chat({ deliversTwice: true });
    await alice.say("hi Bob");
    await alice.say("lunch at noon?");
    await bob.receiveWhatWaits();

    expect(await bob.readOpenedBundles()).toHaveLength(2);
    expect(await bob.show()).toEqual([
      ["inbound", "hi Bob"],
      ["inbound", "lunch at noon?"],
    ]);
  });

  it("shows a line that was lost and sent again once, at each side by the time on it", async () => {
    const { alice, bob } = await chat({ isLost: (n) => n === 0 });
    const lostLine = await alice.say("hi Bob");
    await alice.say("lunch at noon?");
    await bob.receiveWhatWaits();
    expect(await bob.show()).toEqual([["inbound", "lunch at noon?"]]);

    await alice.resend(lostLine.link);
    await bob.receiveWhatWaits();
    expect(await alice.readOutbounds()).toHaveLength(3);
    expect(await alice.show()).toEqual([
      ["outbound", "hi Bob"],
      ["outbound", "lunch at noon?"],
    ]);
    expect(await bob.show()).toEqual([
      ["inbound", "hi Bob"],
      ["inbound", "lunch at noon?"],
    ]);
  });

  it("shows by an earlier reading no line that went out or came in since", async () => {
    const { alice, bob } = await chat();
    await bob.say("hi Alice");
    await alice.receiveWhatWaits();
    const earlier = await alice.reading();
    await alice.say("hi Bob");
    await bob.say("lunch at noon?");
    await alice.receiveWhatWaits();

    expect(await alice.show()).toEqual([
      ["inbound", "hi Alice"],
      ["outbound", "hi Bob"],
      ["inbound", "lunch at noon?"],
    ]);
    expect(await alice.show(earlier)).toEqual([["inbound", "hi Alice"]]);
  });

  it("shows the same lines in the same order when the statements are recorded in another store in an order and in its reverse, each more than once", async () => {
    const { alice, bob } = await chat({ deliversTwice: true, isLatestFirst: true });
    await alice.say("hi Bob");
    await bob.receiveWhatWaits();
    await bob.say("hi Alice");
    await alice.receiveWhatWaits();

    const recorded = Array.from(await (await alice.queryable.store.readHead()).readRoots());
    for (const rootsInOrder of [recorded, recorded.toReversed()]) {
      const copy = newQueryable();
      for (const root of [...rootsInOrder, ...rootsInOrder])
        await copy.store.commit({ roots: [(await Closure.readFrom(root)).root], at: 0 });
      const copied = await new ActionHost(copy, () => 0).reading();
      expect(await alice.show(copied)).toEqual(await alice.show());
    }
  });
});
