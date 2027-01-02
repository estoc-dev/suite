import { type DataObject, encodeObject, type Link, type TaggedObject } from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost } from "@estoc/task";
import { assert, describe, expect, it } from "vitest";
import { encodeObjectLinkingAnywhere } from "../../object/test/objects-linking-anywhere.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { receiveObject } from "../../task/test/hosts.ts";
import { httpTransport } from "../src/http.ts";
import {
  deliverBundleSchema,
  deliveryOutcomeSchema,
  deliveryService,
  latestOutcomesOfBundles,
  MailboxKey,
  mailboxSchema,
  recordedDeliveryOutcomes,
} from "../src/index.ts";
import { MemoryNetwork } from "./memory-network.ts";

const noteSchema = schema("Note", { text: string() });
const hello = encodeObject(noteSchema, { text: "hello, Bob" });
const bob = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(2));

const newQueryable = (): Queryable =>
  new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());

function prepareDelivery() {
  const network = new MemoryNetwork();
  const queryable = newQueryable();
  const queue = network.queue();
  const mailbox = queue.mailbox(bob.publicKey);
  let now = 0;
  const host = new ActionHost(queryable, () => ++now, [deliveryService({ transports: [network.transport] })]);
  return { queryable, host, queue, mailbox, request: encodeObject(deliverBundleSchema, { bundle: hello, mailbox }) };
}

const readHeldRows = async (queryable: Queryable) => new QueryableSnapshot(queryable, await queryable.store.readHead());

const readOutcomes = async (queryable: Queryable) =>
  (await readRows(await readHeldRows(queryable), recordedDeliveryOutcomes)).map(({ data }) => ({
    request: data.request.link,
    isAccepted: data.isAccepted,
    problem: data.problem,
  }));

async function readOutcomeOf(queryable: Queryable, request: DataObject<typeof deliverBundleSchema>) {
  const [outcome, ...others] = await readRows(
    await readHeldRows(queryable),
    recordedDeliveryOutcomes.rowsWhere("request", request.link),
  );
  assert.exists(outcome);
  expect(others).toEqual([]);
  return outcome;
}

describe("a Deliver Bundle written at a host of the delivery service", () => {
  it("has its bundle delivered to its mailbox with all that the bundle links to, and an outcome that says so", async () => {
    const { queryable, host, queue, mailbox } = prepareDelivery();
    const parcel = encodeObject(schema("Parcel", { note: string() }), { note: "for Bob" });
    const request = encodeObject(deliverBundleSchema, { bundle: parcel, mailbox });
    await host.write(request);
    const delivered = await bob.open(queue.takeOne());
    expect(delivered.root.link).toBe(parcel.link);
    expect(delivered.blobs.map(({ link }) => link)).toContain(parcel.schema.link);
    expect(await readOutcomes(queryable)).toEqual([{ request: request.link, isAccepted: true, problem: undefined }]);
  });

  it.each(["gone", "refused"] as const)(
    "has an outcome that says that the mailbox did not take the bundle, and why, where the mailbox turns it back as %s",
    async (kind) => {
      const { queryable, host, queue, request } = prepareDelivery();
      queue.turnBack(kind);
      await host.write(request);
      expect(await readOutcomes(queryable)).toEqual([
        { request: request.link, isAccepted: false, problem: "the queue turns it back" },
      ]);
    },
  );

  it("has an outcome that says why, and not whether the mailbox took the bundle, where that is not known", async () => {
    const { queryable, host, queue, request } = prepareDelivery();
    queue.turnBack("unknown");
    await host.write(request);
    expect(await readOutcomes(queryable)).toEqual([
      { request: request.link, isAccepted: undefined, problem: "the queue turns it back" },
    ]);
  });

  it.each<[string, TaggedObject]>([
    [
      "a mailbox whose transport the service is not given",
      encodeObject(mailboxSchema, {
        key: bob.publicKey,
        transport: encodeObject(httpTransport.schema, { url: "https://mail.example/bob" }),
      }),
    ],
    ["an object of another schema as its mailbox", hello],
  ])("has an outcome that says that the bundle was not taken where it names %s", async (_, mailbox) => {
    const { queryable, host, queue } = prepareDelivery();
    const request = encodeObjectLinkingAnywhere(deliverBundleSchema, { bundle: hello, mailbox });
    await host.write(request);
    const [outcome] = await readOutcomes(queryable);
    expect(outcome).toMatchObject({ request: request.link, isAccepted: false });
    expect(outcome?.problem).toBeTruthy();
    expect(queue.take()).toEqual([]);
  });

  it("is delivered once where it is written again, and once more by a request that comes after its outcome", async () => {
    const { queryable, host, queue, mailbox, request } = prepareDelivery();
    await Promise.all([host.write(request), host.write(request)]);
    await host.write(request);
    expect(queue.take()).toHaveLength(1);

    const after = await readOutcomeOf(queryable, request);
    await host.write(encodeObject(deliverBundleSchema, { bundle: hello, mailbox, after }));
    expect(queue.take()).toHaveLength(1);
    expect(await readOutcomes(queryable)).toHaveLength(2);
  });
});

describe("a Deliver Bundle that a stranger sent", () => {
  it("is not delivered and has no outcome, neither as it comes in nor when the store is opened", async () => {
    const { queryable, host, queue, request } = prepareDelivery();
    await receiveObject(host, request);
    await host.answerHeldRequests();
    expect(await queryable.store.get(request.link)).toBeDefined();
    expect(queue.take()).toEqual([]);
    expect(await readOutcomes(queryable)).toEqual([]);
  });
});

describe("a Deliver Bundle whose store was closed before it had an outcome", () => {
  it("has one that says that what came of it is not known once the store is opened, and is not delivered", async () => {
    const { queryable, host, queue, request } = prepareDelivery();
    await queryable.store.commit([request]);
    await host.answerHeldRequests();
    await host.write(request);
    expect(queue.take()).toEqual([]);
    expect(await readOutcomes(queryable)).toEqual([
      {
        request: request.link,
        isAccepted: undefined,
        problem: "no outcome was recorded before the store was opened again",
      },
    ]);
  });
});

describe("the latest outcomes of bundles", () => {
  const readLatest = async (queryable: Queryable) =>
    (await readRows(await readHeldRows(queryable), latestOutcomesOfBundles)).map(({ data }) => [
      data.bundle.link,
      data.outcome.link,
    ]);

  type Outcome = DataObject<typeof deliveryOutcomeSchema>;

  const { mailbox } = prepareDelivery();

  function attemptOf(
    bundle: TaggedObject,
    after: Outcome | undefined,
    isAccepted: boolean | undefined,
    at: number,
    to = mailbox,
  ) {
    const request = encodeObject(deliverBundleSchema, { bundle, mailbox: to, ...(after !== undefined && { after }) });
    const outcome = encodeObject(deliveryOutcomeSchema, {
      request,
      at,
      ...(isAccepted !== undefined && { isAccepted }),
      ...(isAccepted !== true && { problem: "offline" }),
    });
    return { request, outcome };
  }

  async function latestAmong(...outcomes: readonly Outcome[]): Promise<Link<unknown>[][]> {
    const queryable = newQueryable();
    await queryable.store.commit(
      await Promise.all(outcomes.map(async (outcome) => outcome.readLinkedObject(outcome.data.request.link))),
    );
    await queryable.store.commit(outcomes);
    return readLatest(queryable);
  }

  it("hold of each bundle the outcome that no request comes after, whatever the time of each", async () => {
    const goodbye = encodeObject(noteSchema, { text: "goodbye" });
    const first = attemptOf(hello, undefined, undefined, 9);
    const second = attemptOf(hello, first.outcome, false, 5);
    const other = attemptOf(goodbye, undefined, true, 7);
    const latest = await latestAmong(first.outcome, second.outcome, other.outcome);
    expect(new Set(latest)).toEqual(
      new Set([
        [hello.link, second.outcome.link],
        [goodbye.link, other.outcome.link],
      ]),
    );
  });

  it.each([
    { other: "was refused", isAccepted: false },
    { other: "is not known", isAccepted: undefined },
  ])(
    "hold one that was accepted before a later one that $other, where both come after one outcome",
    async ({ isAccepted }) => {
      const first = attemptOf(hello, undefined, undefined, 1);
      const accepted = attemptOf(hello, first.outcome, true, 2);
      const elsewhere = new MemoryNetwork().queue().mailbox(bob.publicKey);
      const other = attemptOf(hello, first.outcome, isAccepted, 3, elsewhere);
      expect(await latestAmong(first.outcome, accepted.outcome, other.outcome)).toEqual([
        [hello.link, accepted.outcome.link],
      ]);
    },
  );

  it.each([
    { refusedAt: 2, unknownAt: 3 },
    { refusedAt: 3, unknownAt: 2 },
  ])(
    "hold one that is not known before one that was refused at another mailbox, where both come after one outcome: $unknownAt, $refusedAt",
    async ({ refusedAt, unknownAt }) => {
      const first = attemptOf(hello, undefined, false, 1);
      const unknown = attemptOf(hello, first.outcome, undefined, unknownAt);
      const elsewhere = new MemoryNetwork().queue().mailbox(bob.publicKey);
      const refused = attemptOf(hello, first.outcome, false, refusedAt, elsewhere);
      expect(await latestAmong(first.outcome, unknown.outcome, refused.outcome)).toEqual([
        [hello.link, unknown.outcome.link],
      ]);
    },
  );

  it("hold the refusal of the latest time, where each that comes after one outcome was refused", async () => {
    const first = attemptOf(hello, undefined, undefined, 1);
    const elsewhere = new MemoryNetwork().queue().mailbox(bob.publicKey);
    const earlier = attemptOf(hello, first.outcome, false, 2);
    const later = attemptOf(hello, first.outcome, false, 3, elsewhere);
    expect(await latestAmong(first.outcome, earlier.outcome, later.outcome)).toEqual([
      [hello.link, later.outcome.link],
    ]);
  });

  it("hold none of a bundle while the request that comes after its last outcome has none", async () => {
    const queryable = newQueryable();
    const first = attemptOf(hello, undefined, false, 1);
    const second = attemptOf(hello, first.outcome, true, 2);
    await queryable.store.commit([first.request, first.outcome, second.request]);
    expect(await readLatest(queryable)).toEqual([]);
    await queryable.store.commit([second.outcome]);
    expect(await readLatest(queryable)).toEqual([[hello.link, second.outcome.link]]);
  });

  it("hold none that a stranger sent", async () => {
    const { queryable, host, request } = prepareDelivery();
    await queryable.store.commit([request]);
    await receiveObject(host, encodeObject(deliveryOutcomeSchema, { request, isAccepted: true, at: 1 }));
    expect(await readLatest(queryable)).toEqual([]);
  });
});
