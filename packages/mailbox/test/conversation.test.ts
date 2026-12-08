import { decodeBundle, encodeBundle } from "@estoc/bundle";
import { CollectionQueryable, FunctionTable, indexOver, NamedFunction, recordedStatements } from "@estoc/collection";
import { type EncodedObject, encodeObject, type Link, LinkValue, readObject, readObjectNaming } from "@estoc/object";
import { type DataOf, integer, link, schema, string } from "@estoc/schema";
import { BlobsBackend, recordSchema, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { inboundSchema, type Reading, ReceiveBundleTask, Tasks } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { type Inbox, type MailboxData, outboundSchema, Post } from "../src/index.ts";
import { type Faults, MemoryNetwork, type Queue } from "./memory-network.ts";

const line = schema("Line", { text: string() });

type Direction = "inbound" | "outbound";
type Mailbox = Link<EncodedObject<MailboxData>>;
const delivery = schema("Delivery", {
  direction: string(),
  mailbox: link<EncodedObject>(),
  at: integer(),
  bundle: link<never>(),
});
type Delivery = DataOf<typeof delivery>;

const deliveriesOfStatement = new NamedFunction(
  crypto.randomUUID(),
  "deliveries",
  delivery,
  async function* ({ link }, reader) {
    const inbound = await readObjectNaming(reader, link, inboundSchema);
    // why: what was handed over out of band came in at no mailbox, and gives no row.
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

const newQueryable = () =>
  new CollectionQueryable(new Store(new BlobsBackend(nodeDatabase())), new FunctionTable([deliveriesOfStatement]));

async function all<T>(items: AsyncIterable<T>): Promise<T[]> {
  const values: T[] = [];
  for await (const item of items) values.push(item);
  return values;
}

async function conversation(reading: Reading, mine: Mailbox, theirs: Mailbox): Promise<Delivery[]> {
  const rows = deliveries.boundTo(reading.snapshot);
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
  readonly queryable: CollectionQueryable;
  readonly tasks: Tasks;
  readonly post: Post;
}

async function handOver(from: Person, to: Person, root: Link<unknown>) {
  const bundle = decodeBundle(encodeBundle(root, (await from.queryable.store.closure(root)).values()));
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
    const inbox = await owner.post.openInbox(() => queue.transport);
    await handOver(owner, peer, inbox.mailbox);
    return { mailbox: inbox.mailbox, inbox, queue };
  };
  const atAlice = await mailboxFor(alice, bob);
  const atBob = await mailboxFor(bob, alice);

  const say = async ({ queryable, post }: Person, to: Mailbox, text: string) => {
    const object = encodeObject(line, { text });
    await queryable.store.commit({ roots: [object.link], blobs: [object.bytes, ...line.blobs] });
    await (await post.outbox(to)).send(object.link);
    return object;
  };
  const receiveWhatWaits = async ({ inbox, queue }: { inbox: Inbox; queue: Queue }) => {
    for (const ciphertext of queue.take()) await inbox.receive(ciphertext);
  };

  const show = async (mine: Mailbox, theirs: Mailbox, reading: Reading) =>
    Promise.all(
      (await conversation(reading, mine, theirs)).map(async ({ direction, bundle }) => {
        const { data } = await readObject(reading, bundle.link, line);
        return [direction, data.text];
      }),
    );
  const recorded = async ({ queryable }: Person, direction: Direction) =>
    all(
      deliveries
        .rowsWhere("direction", direction)
        .boundTo(queryable.collectionOf(await queryable.store.snapshot()))
        .orderedBy("mailbox", "at", "bundle"),
    );

  return {
    alice: {
      say: (text: string) => say(alice, atBob.mailbox, text),
      receiveWhatWaits: () => receiveWhatWaits(atAlice),
      reading: () => alice.tasks.reading(),
      show: async (reading?: Reading) => show(atAlice.mailbox, atBob.mailbox, reading ?? (await alice.tasks.reading())),
      recorded: (direction: Direction) => recorded(alice, direction),
      resend: async (root: Link<unknown>) => (await alice.post.outbox(atBob.mailbox)).send(root),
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
    const { alice, bob } = await chat({ twice: true });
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
    const { alice, bob } = await chat({ lost: (n) => n === 0 });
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
    const { alice, bob } = await chat({ twice: true, isLatestFirst: true });
    await alice.say("hi Bob");
    await bob.receiveWhatWaits();
    await bob.say("hi Alice");
    await alice.receiveWhatWaits();

    // why: the copy writes its own Records, so those of Alice's store are left out of what it is given.
    const copy = newQueryable();
    const statements = await recordedStatements
      .boundTo(alice.queryable.collectionOf(await alice.queryable.store.snapshot()))
      .members();
    const written = new Set<Link<unknown>>(
      statements.flatMap((statement) => [
        statement,
        encodeObject(recordSchema, { object: new LinkValue(statement) }).link,
      ]),
    );
    const heldLinks = (await alice.queryable.collectionOf(await alice.queryable.store.snapshot()).members()).filter(
      (link) => !written.has(link),
    );
    const heldBlobs = await Promise.all(heldLinks.map((link) => alice.queryable.store.get(link)));
    await copy.store.commit({ roots: heldLinks, blobs: heldBlobs.filter((bytes) => bytes !== undefined) });
    for (const statement of [...statements, ...statements].reverse()) {
      const bytes = await alice.queryable.store.get(statement);
      assert.exists(bytes);
      await copy.store.commit({ statements: [statement], blobs: [bytes] });
    }
    const copied = await new Tasks(copy, () => 0).reading();
    expect(await alice.conversation(copied)).toEqual(await alice.conversation(await alice.reading()));
  });
});
