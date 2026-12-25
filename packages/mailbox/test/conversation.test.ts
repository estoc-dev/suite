import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { Closure, DataObject, type DataOf, encodeObject, type Link, objectFitting, TaggedObject } from "@estoc/object";
import {
  ascending,
  FunctionTable,
  heldBlobs,
  NamedFunction,
  type Queryable,
  QueryableSnapshot,
  recordedStatements,
} from "@estoc/query";
import { recordSchema } from "@estoc/record";
import { integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table";
import { inboundSchema, type Reading, ReceiveBundleTask, Tasks } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { heldLinksIn } from "../../query/test/links-read.ts";
import { newRecordStore, wrappedStoreOf } from "../../record/test/stores.ts";
import { type Inbox, MailboxKey, mailboxSchema, outboundSchema, Post } from "../src/index.ts";
import { type Faults, MemoryNetwork, type Queue } from "./memory-network.ts";

const line = schema("Line", { text: string() });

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
    yield { direction: "inbound", mailbox: via, at, bundle };
  }
  const outbound = objectFitting(object, outboundSchema);
  if (outbound !== undefined) {
    const { mailbox, at, bundle } = outbound.data;
    yield { direction: "outbound", mailbox, at, bundle };
  }
});
const deliveries = recordedStatements.rowsOfFunction(deliveriesOfStatement);

const newQueryable = () =>
  new TableQueryable(
    newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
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
  readonly tasks: Tasks;
  readonly post: Post;
}

async function handOver(from: Person, to: Person, root: Link<unknown>) {
  const bundle = decodeBundle(
    encodeBundle(
      root,
      (await Closure.readFrom(await (await from.queryable.store.snapshot()).readObject(root))).blobs.values(),
    ),
  );
  await to.tasks.run(new ReceiveBundleTask(bundle));
}

async function chat(faults: Faults = {}) {
  const network = new MemoryNetwork(faults);
  let now = 0;
  const clock = () => ++now;
  const person = (): Person => {
    const queryable = newQueryable();
    const tasks = new Tasks(queryable, clock);
    return { queryable, tasks, post: new Post(tasks, { transports: [network.transport] }) };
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
    post.outbox(new DataObject(await (await queryable.store.snapshot()).readObject(to), mailboxSchema));
  const say = async (person: Person, to: Mailbox, text: string) => {
    const object = encodeObject(line, { text });
    await (await outboxOf(person, to)).send(object);
    return object;
  };
  const receiveWhatWaits = async ({ inbox, queue }: { inbox: Inbox; queue: Queue }) => {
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
    new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
      deliveries
        .rowsWhere("direction", direction)
        .orderedBy(ascending("mailbox"), ascending("at"), ascending("bundle")),
    );

  return {
    alice: {
      say: (text: string) => say(alice, atBob.mailbox, text),
      receiveWhatWaits: () => receiveWhatWaits(atAlice),
      reading: () => alice.tasks.reading(),
      show: async (reading?: Reading) => show(atAlice.mailbox, atBob.mailbox, reading ?? (await alice.tasks.reading())),
      recorded: (direction: Direction) => recorded(alice, direction),
      resend: async (root: Link<unknown>) => {
        const snapshot = await alice.queryable.store.snapshot();
        return (await outboxOf(alice, atBob.mailbox)).send(await snapshot.readObject(root));
      },
      queryable: alice.queryable,
      conversation: (reading: Reading) => conversation(reading, atAlice.mailbox, atBob.mailbox),
    },
    bob: {
      say: (text: string) => say(bob, atAlice.mailbox, text),
      receiveWhatWaits: () => receiveWhatWaits(atBob),
      show: async () => show(atBob.mailbox, atAlice.mailbox, await bob.tasks.reading()),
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

  it("reads the same when the statements are recorded in another order and more than once", async () => {
    const { alice, bob } = await chat({ deliversTwice: true, isLatestFirst: true });
    await alice.say("hi Bob");
    await bob.receiveWhatWaits();
    await bob.say("hi Alice");
    await alice.receiveWhatWaits();

    // why: the copy writes its own Records, so those of Alice's store are left out of what it is given.
    const copy = newQueryable();
    const records = await new QueryableSnapshot(alice.queryable, await alice.queryable.store.snapshot()).rowsOf(
      heldBlobs.rowsOf(recordSchema),
    );
    const statements = records.map(({ data }) => data.object.link).sort();
    const written = new Set<Link<unknown>>([...statements, ...records.map(({ link }) => link)]);
    const heldLinks = (await heldLinksIn(alice.queryable)).filter((link) => !written.has(link));
    const held = await alice.queryable.store.snapshot();
    const closureRootAt = async (link: Link<unknown>) => (await Closure.readFrom(await held.readObject(link))).root;
    const blobsToCopy = await Promise.all(heldLinks.map((link) => held.readBlob(link)));
    await wrappedStoreOf(copy.store).commit({
      roots: await Promise.all(
        blobsToCopy.filter((blob) => blob instanceof TaggedObject).map(({ link }) => closureRootAt(link)),
      ),
    });
    for (const statement of [...statements, ...statements].reverse()) {
      await copy.store.commit({ roots: [await closureRootAt(statement)] });
    }
    const copied = await new Tasks(copy, () => 0).reading();
    expect(await alice.conversation(copied)).toEqual(await alice.conversation(await alice.reading()));
  });
});
