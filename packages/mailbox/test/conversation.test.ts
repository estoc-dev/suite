import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { collectionSchema } from "@estoc/collection";
import { Closure, DataObject, type DataOf, encodeObject, type Link, objectFitting } from "@estoc/object";
import {
  arrivals,
  ascending,
  FunctionTable,
  NamedFunction,
  type Queryable,
  QueryableSnapshot,
  type RowQuery,
  roots,
} from "@estoc/query";
import { link, schema, string, unixMilliseconds } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost, inboundSchema, type Reading } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { MailboxKey, mailboxSchema, outboundSchema } from "../src/index.ts";
import { type Faults, MemoryNetwork, type Queue } from "./memory-network.ts";
import { receiveBundle, type StoredInbox, StoredPost } from "./stored-post.ts";

const line = schema("Line", { text: string() });

type Direction = "inbound" | "outbound";
type Mailbox = Link<DataObject<typeof mailboxSchema>>;
const delivery = schema("Delivery", { mailbox: link<DataObject>(), at: unixMilliseconds(), bundle: link() });
type Delivery = DataOf<typeof delivery> & { readonly direction: Direction };

const membersOfInbound = new NamedFunction(
  crypto.randomUUID(),
  "members of inbound",
  schema("Member Of Inbound", { inbound: link(), mailbox: link<DataObject>(), bundle: link() }),
  async function* (object) {
    const inbound = objectFitting(object, inboundSchema);
    // why: what was handed over out of band came in at no mailbox, and gives no row.
    if (inbound?.data.via === undefined) return;
    const mailbox = await inbound.readLinkedBlob(inbound.data.via.link);
    const collection = new DataObject(await inbound.readLinkedObject(inbound.data.collection.link), collectionSchema);
    for (const root of collection.data.roots)
      yield { inbound, mailbox, bundle: await collection.readLinkedBlob(root.link) };
  },
);
// why: an Inbound holds no time, so when it came in is the arrival that the store tells of it.
const deliveries: Record<Direction, RowQuery<typeof delivery>> = {
  inbound: roots
    .rowsOfFunction(membersOfInbound)
    .rowsJoinedWhere(arrivals, (sides) => [sides.same("inbound", "object")])
    .rowsTaking(delivery, (taking) => [
      taking.fieldAt("mailbox", "left", "mailbox"),
      taking.fieldAt("at", "right", "at"),
      taking.fieldAt("bundle", "left", "bundle"),
    ]),
  outbound: roots
    .rowsOf(outboundSchema)
    .rowsTaking(delivery, (taking) => [
      taking.field("mailbox", "mailbox"),
      taking.field("at", "at"),
      taking.field("bundle", "bundle"),
    ]),
};

const newQueryable = () =>
  new TableQueryable(
    new Store(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable([membersOfInbound]),
  );

async function conversation(reading: Reading, mine: Mailbox, theirs: Mailbox): Promise<Delivery[]> {
  const first = async (direction: Direction, mailbox: Mailbox) => {
    const seenBundles = new Set<Link<unknown>>();
    const selectedRows = deliveries[direction].rowsWhere("mailbox", mailbox);
    return (await reading.rowsInOrderOf(selectedRows.orderedBy(ascending("at"), ascending("bundle"))))
      .map(({ data }) => ({ ...data, direction }))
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
    const inbox = await owner.post.openInbox(await MailboxKey.generate(), queue.transport);
    await handOver(owner, peer, inbox.mailbox);
    return { mailbox: inbox.mailbox, inbox, queue };
  };
  const atAlice = await mailboxFor(alice, bob);
  const atBob = await mailboxFor(bob, alice);

  const outboxOf = async ({ queryable, post }: Person, to: Mailbox) =>
    post.outbox(new DataObject(await (await queryable.store.readHead()).readObject(to), mailboxSchema));
  const say = async (person: Person, to: Mailbox, text: string) => {
    const object = encodeObject(line, { text });
    await (await outboxOf(person, to)).send(object);
    return object;
  };
  const receiveWhatWaits = async ({ inbox, queue }: { inbox: StoredInbox; queue: Queue }) => {
    for (const ciphertext of queue.take()) await inbox.receive(ciphertext);
  };

  const show = async (mine: Mailbox, theirs: Mailbox, reading: Reading) =>
    Promise.all(
      (await conversation(reading, mine, theirs)).map(async ({ direction, bundle }) => {
        const { data } = new DataObject(await reading.readObject(bundle.link), line);
        return [direction, data.text];
      }),
    );
  const recorded = async ({ queryable }: Person, direction: Direction) =>
    new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
      deliveries[direction].orderedBy(ascending("mailbox"), ascending("at"), ascending("bundle")),
    );

  return {
    alice: {
      say: (text: string) => say(alice, atBob.mailbox, text),
      receiveWhatWaits: () => receiveWhatWaits(atAlice),
      reading: () => alice.host.reading(),
      show: async (reading?: Reading) => show(atAlice.mailbox, atBob.mailbox, reading ?? (await alice.host.reading())),
      recorded: (direction: Direction) => recorded(alice, direction),
      resend: async (root: Link<unknown>) => {
        const snapshot = await alice.queryable.store.readHead();
        return (await outboxOf(alice, atBob.mailbox)).send(await snapshot.readObject(root));
      },
      queryable: alice.queryable,
      conversation: (reading: Reading) => conversation(reading, atAlice.mailbox, atBob.mailbox),
    },
    bob: {
      say: (text: string) => say(bob, atAlice.mailbox, text),
      receiveWhatWaits: () => receiveWhatWaits(atBob),
      show: async () => show(atBob.mailbox, atAlice.mailbox, await bob.host.reading()),
      recorded: (direction: Direction) => recorded(bob, direction),
    },
  };
}

describe("a conversation", () => {
  it("reads at each side in the order things happened there, from the records of what came in and went out", async () => {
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

  it("shows a line that arrived twice once, and records once that it came in", async () => {
    const { alice, bob } = await chat({ deliversTwice: true });
    await alice.say("hi Bob");
    await alice.say("lunch at noon?");
    await bob.receiveWhatWaits();

    expect(await bob.recorded("inbound")).toHaveLength(2);
    expect(await bob.show()).toEqual([
      ["inbound", "hi Bob"],
      ["inbound", "lunch at noon?"],
    ]);
  });

  it("shows a line that was lost and sent again once, when it first went out and when it came in", async () => {
    const { alice, bob } = await chat({ isLost: (n) => n === 0 });
    const lostLine = await alice.say("hi Bob");
    await alice.say("lunch at noon?");
    await bob.receiveWhatWaits();
    expect(await bob.show()).toEqual([["inbound", "lunch at noon?"]]);

    await alice.resend(lostLine.link);
    await bob.receiveWhatWaits();
    expect(await alice.recorded("outbound")).toHaveLength(3);
    expect(await alice.show()).toEqual([
      ["outbound", "hi Bob"],
      ["outbound", "lunch at noon?"],
    ]);
    expect(await bob.show()).toEqual([
      ["inbound", "lunch at noon?"],
      ["inbound", "hi Bob"],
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

  it("shows the same lines when the statements are recorded in another store in an order and in its reverse, each more than once", async () => {
    const { alice, bob } = await chat({ deliversTwice: true, isLatestFirst: true });
    await alice.say("hi Bob");
    await bob.receiveWhatWaits();
    await bob.say("hi Alice");
    await alice.receiveWhatWaits();

    // why: the times are left out, as a line that came in is shown at the time that the store reading it took it.
    const linesOf = (shownDeliveries: readonly Delivery[]) =>
      shownDeliveries.map(({ direction, bundle }) => `${direction} ${bundle.link}`).sort();
    const recorded = Array.from(await (await alice.queryable.store.readHead()).readRoots());
    for (const rootsInOrder of [recorded, recorded.toReversed()]) {
      const copy = newQueryable();
      for (const root of [...rootsInOrder, ...rootsInOrder])
        await copy.store.commit({ roots: [(await Closure.readFrom(root)).root], at: 0 });
      const copied = await new ActionHost(copy, () => 0).reading();
      expect(linesOf(await alice.conversation(copied))).toEqual(
        linesOf(await alice.conversation(await alice.reading())),
      );
    }
  });
});
