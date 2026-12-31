import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { Closure, DataObject, type DataOf, encodeObject, type Link, objectFitting } from "@estoc/object";
import { ascending, FunctionTable, NamedFunction, type Queryable, QueryableSnapshot, roots } from "@estoc/query";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost, inboundSchema, type Reading } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { dispatchSchema, MailboxKey, mailboxSchema, outboundSchema } from "../src/index.ts";
import { type Faults, MemoryNetwork, type Queue } from "./memory-network.ts";
import { receiveBundle, type StoredInbox, StoredPost } from "./stored-post.ts";

const line = schema("Line", { text: string(), at: integer() });

type Direction = "inbound" | "outbound";
type Mailbox = Link<DataObject<typeof mailboxSchema>>;
const delivery = schema("Delivery", {
  direction: string(),
  mailbox: link<DataObject>(),
  at: integer(),
  bundle: link(),
});
type Delivery = DataOf<typeof delivery>;

const deliveriesOfStatement = new NamedFunction(crypto.randomUUID(), "deliveries", delivery, async function* (object) {
  const inbound = objectFitting(object, inboundSchema);
  // why: what was handed over out of band came in at no mailbox, and gives no row.
  if (inbound?.data.via !== undefined) {
    const { via, at, bundle } = inbound.data;
    yield {
      direction: "inbound",
      mailbox: await inbound.readLinkedBlob(via.link),
      at,
      bundle: await inbound.readLinkedBlob(bundle.link),
    };
  }
  const outbound = objectFitting(object, outboundSchema);
  if (outbound !== undefined) {
    const dispatch = new DataObject(await outbound.readLinkedObject(outbound.data.dispatch.link), dispatchSchema);
    const { mailbox, bundle } = dispatch.data;
    // why: a Dispatch holds no time, so what went out is told by when it was said. What is no line was handed
    // over to be sent on, and gives no row.
    const said = objectFitting(await dispatch.readLinkedObject(bundle.link), line);
    if (said !== undefined)
      yield {
        direction: "outbound",
        mailbox: await dispatch.readLinkedBlob(mailbox.link),
        at: said.data.at,
        bundle: said,
      };
  }
});
const deliveries = roots.rowsOfFunction(deliveriesOfStatement);

const newQueryable = () =>
  new TableQueryable(
    new Store(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable([deliveriesOfStatement]),
  );

async function conversation(reading: Reading, mine: Mailbox, theirs: Mailbox): Promise<Delivery[]> {
  const first = async (direction: Direction, mailbox: Mailbox) => {
    const seenBundles = new Set<Link<unknown>>();
    const selectedRows = deliveries.rowsWhere("direction", direction).rowsWhere("mailbox", mailbox);
    return (await reading.rowsInOrderOf(selectedRows.orderedBy(ascending("at"), ascending("bundle"))))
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

  const send = async (
    { queryable, post }: Person,
    to: Mailbox,
    object: Parameters<StoredPost["send"]>[0],
    after?: Parameters<StoredPost["send"]>[2],
  ) => post.send(object, new DataObject(await (await queryable.store.readHead()).readObject(to), mailboxSchema), after);
  const say = async (person: Person, to: Mailbox, text: string) =>
    send(person, to, encodeObject(line, { text, at: clock() }));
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
      deliveries
        .rowsWhere("direction", direction)
        .orderedBy(ascending("mailbox"), ascending("at"), ascending("bundle")),
    );

  return {
    alice: {
      say: (text: string) => say(alice, atBob.mailbox, text),
      receiveWhatWaits: () => receiveWhatWaits(atAlice),
      reading: () => alice.host.reading(),
      show: async (reading?: Reading) => show(atAlice.mailbox, atBob.mailbox, reading ?? (await alice.host.reading())),
      recorded: (direction: Direction) => recorded(alice, direction),
      sendAgainAfter: async (dispatch: Awaited<ReturnType<typeof say>>) => {
        const bundle = await dispatch.readLinkedObject(dispatch.data.bundle.link);
        await send(alice, atBob.mailbox, bundle, dispatch);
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

  it("shows a line that arrived twice once, though each arrival is recorded", async () => {
    const { alice, bob } = await chat({ deliversTwice: true });
    await alice.say("hi Bob");
    await alice.say("lunch at noon?");
    await bob.receiveWhatWaits();

    expect(await bob.recorded("inbound")).toHaveLength(4);
    expect(await bob.show()).toEqual([
      ["inbound", "hi Bob"],
      ["inbound", "lunch at noon?"],
    ]);
  });

  it("shows a line that was lost and sent again once, by when it was said and by when it came in", async () => {
    const { alice, bob } = await chat({ isLost: (n) => n === 0 });
    const lostDispatch = await alice.say("hi Bob");
    await alice.say("lunch at noon?");
    await bob.receiveWhatWaits();
    expect(await bob.show()).toEqual([["inbound", "lunch at noon?"]]);

    await alice.sendAgainAfter(lostDispatch);
    await bob.receiveWhatWaits();
    expect(await alice.recorded("outbound")).toHaveLength(2);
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

  it("reads the same when the statements are recorded in an order and in its reverse, each more than once", async () => {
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
      expect(await alice.conversation(copied)).toEqual(await alice.conversation(await alice.reading()));
    }
  });
});
