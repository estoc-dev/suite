import { type App, listedAction, Runtime } from "@estoc/app";
import { encodeObject, type Link } from "@estoc/object";
import { type Queryable, QueryableSnapshot } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { ActionHost } from "@estoc/task";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { dispatchDelivery, MailboxKey, recordedDispatches, send } from "../src/index.ts";
import { MemoryNetwork, type Queue } from "./memory-network.ts";

const note = schema("Note", { text: string() });
const hello = encodeObject(note, { text: "hello, Bob" });
const bob = await MailboxKey.fromSecretKey(new Uint8Array(32).fill(2));

function prepareSender() {
  const network = new MemoryNetwork();
  const queryable = new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());
  const app: App = {
    lists: [],
    actions: [listedAction(send)],
    triggers: [dispatchDelivery({ transports: [network.transport] })],
    functions: [],
  };
  let now = 1000;
  const host = new ActionHost(queryable, () => now++);
  return {
    queryable,
    queue: network.queue(),
    otherQueue: network.queue(),
    async sendHelloTo(queue: Queue): Promise<Link<unknown>> {
      const request = encodeObject(send.requestSchema, { root: hello, mailbox: queue.mailbox(bob.publicKey) });
      return (await host.perform(send, request)).result.data.dispatch.link;
    },
    runTriggers() {
      const controller = new AbortController();
      const triggerRun = new Runtime(queryable, app).runTriggers(controller.signal);
      const stop = async () => {
        controller.abort();
        await triggerRun;
      };
      onTestFinished(stop);
      return { stop };
    },
  };
}

async function readDispatches(queryable: Queryable) {
  const rows = await new QueryableSnapshot(queryable, await queryable.store.readHead())
    .bind(recordedDispatches)
    .readRoots();
  return Array.from(rows, ({ data }) => data);
}

async function readDeliveredDispatchLinks(queryable: Queryable): Promise<Link<unknown>[]> {
  return (await readDispatches(queryable))
    .filter(({ outbound }) => outbound !== undefined)
    .map(({ dispatch }) => dispatch.link)
    .sort();
}

async function readUndeliveredKinds(queryable: Queryable): Promise<[Link<unknown>, string | undefined][]> {
  return (await readDispatches(queryable)).map(({ dispatch, undeliveredKind }) => [dispatch.link, undeliveredKind]);
}

describe("the delivery of the Dispatches of a store", () => {
  it("sends a Dispatch that the store recorded before it ran and one that the store records while it runs, each once", async () => {
    const { queryable, queue, sendHelloTo, runTriggers } = prepareSender();
    const earlier = await sendHelloTo(queue);

    runTriggers();
    await vi.waitFor(async () => expect(await readDeliveredDispatchLinks(queryable)).toEqual([earlier]));
    const later = await sendHelloTo(queue);
    await vi.waitFor(async () => expect(await readDeliveredDispatchLinks(queryable)).toEqual([earlier, later].sort()));

    const sentRoots = await Promise.all(queue.take().map(async (ciphertext) => (await bob.open(ciphertext)).root.link));
    expect(sentRoots).toEqual([hello.link, hello.link]);
    expect(queue.attemptCount()).toBe(2);
  });

  it.each(["later", "gone", "refused"] as const)(
    "records a Dispatch that its mailbox turns back as %s as undelivered of that kind, and sends it once however the store goes on",
    async (kind) => {
      const { queryable, queue, otherQueue, sendHelloTo, runTriggers } = prepareSender();
      queue.turnBack(kind);
      const turnedBack = await sendHelloTo(queue);
      runTriggers();
      await vi.waitFor(async () => expect(await readUndeliveredKinds(queryable)).toEqual([[turnedBack, kind]]));

      queue.takeAgain();
      const other = await sendHelloTo(otherQueue);
      await vi.waitFor(async () => expect(await readDeliveredDispatchLinks(queryable)).toEqual([other]));
      expect(queue.attemptCount()).toBe(1);
      expect(otherQueue.attemptCount()).toBe(1);
    },
  );

  it("sends no Dispatch again that the store records as undelivered, once it runs anew", async () => {
    const { queryable, queue, otherQueue, sendHelloTo, runTriggers } = prepareSender();
    queue.turnBack("later");
    const turnedBack = await sendHelloTo(queue);
    const firstRun = runTriggers();
    await vi.waitFor(async () => expect(await readUndeliveredKinds(queryable)).toEqual([[turnedBack, "later"]]));
    await firstRun.stop();

    queue.takeAgain();
    runTriggers();
    const other = await sendHelloTo(otherQueue);
    await vi.waitFor(async () => expect(await readDeliveredDispatchLinks(queryable)).toEqual([other]));
    expect(queue.attemptCount()).toBe(1);
  });

  it("sends a Dispatch of the same bundle to the same mailbox at another time apart from one that was turned back", async () => {
    const { queryable, queue, sendHelloTo, runTriggers } = prepareSender();
    queue.turnBack("later");
    const turnedBack = await sendHelloTo(queue);
    runTriggers();
    await vi.waitFor(async () => expect(await readUndeliveredKinds(queryable)).toEqual([[turnedBack, "later"]]));

    queue.takeAgain();
    const sentAgain = await sendHelloTo(queue);
    await vi.waitFor(async () => expect(await readDeliveredDispatchLinks(queryable)).toEqual([sentAgain]));
    expect(new Map(await readUndeliveredKinds(queryable)).get(turnedBack)).toBe("later");
  });

  it("sends the Dispatches to other mailboxes while one mailbox gives no answer, and that one once", async () => {
    const { queryable, queue, otherQueue, sendHelloTo, runTriggers } = prepareSender();
    queue.holdAnswers();
    otherQueue.turnBack("later");
    const unanswered = await sendHelloTo(queue);
    const turnedBack = await sendHelloTo(otherQueue);
    runTriggers();
    await vi.waitFor(async () => expect(new Map(await readUndeliveredKinds(queryable)).get(turnedBack)).toBe("later"));

    otherQueue.takeAgain();
    const sentWhileUnanswered = await sendHelloTo(otherQueue);
    await vi.waitFor(async () => expect(await readDeliveredDispatchLinks(queryable)).toEqual([sentWhileUnanswered]));
    expect(queue.attemptCount()).toBe(1);

    queue.giveAnswers();
    await vi.waitFor(async () =>
      expect(await readDeliveredDispatchLinks(queryable)).toEqual([unanswered, sentWhileUnanswered].sort()),
    );
    expect(queue.attemptCount()).toBe(1);
  });

  it("leaves pending a Dispatch whose delivery fails with no undelivered message, and sends it once it runs anew", async () => {
    const { queryable, queue, otherQueue, sendHelloTo, runTriggers } = prepareSender();
    queue.failOnce(new Error("the queue broke"));
    const failed = await sendHelloTo(queue);
    const firstRun = runTriggers();
    await vi.waitFor(() => expect(queue.attemptCount()).toBe(1));
    const other = await sendHelloTo(otherQueue);
    await vi.waitFor(async () => expect(await readDeliveredDispatchLinks(queryable)).toEqual([other]));
    expect(await readUndeliveredKinds(queryable)).toContainEqual([failed, undefined]);
    expect(queue.attemptCount()).toBe(1);
    await firstRun.stop();

    runTriggers();
    await vi.waitFor(async () => expect(await readDeliveredDispatchLinks(queryable)).toEqual([failed, other].sort()));
  });
});
