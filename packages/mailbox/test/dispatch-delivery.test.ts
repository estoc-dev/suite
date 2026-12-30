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

// why: a Dispatch that was not delivered is delivered again a second later.
const PAST_RETRY_DELAY_MILLISECONDS = 1500;
const pastRetrying = { timeout: 5000 };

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

async function deliveredDispatchesIn(queryable: Queryable): Promise<Link<unknown>[]> {
  const rows = await new QueryableSnapshot(queryable, await queryable.store.readHead())
    .bind(recordedDispatches)
    .readRoots();
  return Array.from(rows)
    .filter(({ data }) => data.outbound !== undefined)
    .map(({ data }) => data.dispatch.link)
    .sort();
}

describe("the delivery of the Dispatches of a store", () => {
  it("delivers a Dispatch that the store recorded before it ran and one that the store records while it runs, each once", async () => {
    const { queryable, queue, sendHelloTo, runTriggers } = prepareSender();
    const earlier = await sendHelloTo(queue);

    runTriggers();
    await vi.waitFor(async () => expect(await deliveredDispatchesIn(queryable)).toEqual([earlier]));
    const later = await sendHelloTo(queue);
    await vi.waitFor(async () => expect(await deliveredDispatchesIn(queryable)).toEqual([earlier, later].sort()));

    const sentRoots = await Promise.all(queue.take().map(async (ciphertext) => (await bob.open(ciphertext)).root.link));
    expect(sentRoots).toEqual([hello.link, hello.link]);
  });

  it("delivers again a Dispatch that its mailbox turned back as one to send later", pastRetrying, async () => {
    const { queryable, queue, sendHelloTo, runTriggers } = prepareSender();
    queue.turnBack("later");
    const dispatch = await sendHelloTo(queue);
    runTriggers();
    await vi.waitFor(() => expect(queue.attemptCount()).toBeGreaterThan(0));
    expect(await deliveredDispatchesIn(queryable)).toEqual([]);

    queue.takeAgain();
    await vi.waitFor(async () => expect(await deliveredDispatchesIn(queryable)).toEqual([dispatch]), pastRetrying);
  });

  it.each(["gone", "refused"] as const)(
    "delivers a Dispatch that its mailbox turned back as %s once while it runs, and delivers the others",
    pastRetrying,
    async (kind) => {
      const { queryable, queue, otherQueue, sendHelloTo, runTriggers } = prepareSender();
      queue.turnBack(kind);
      await sendHelloTo(queue);
      const other = await sendHelloTo(otherQueue);
      runTriggers();
      await vi.waitFor(async () => expect(await deliveredDispatchesIn(queryable)).toEqual([other]));

      await new Promise((resolve) => setTimeout(resolve, PAST_RETRY_DELAY_MILLISECONDS));
      expect(queue.attemptCount()).toBe(1);
      expect(otherQueue.attemptCount()).toBe(1);
      expect(await deliveredDispatchesIn(queryable)).toEqual([other]);
    },
  );

  it("delivers again once it runs anew a Dispatch that its mailbox turned back as gone", async () => {
    const { queryable, queue, sendHelloTo, runTriggers } = prepareSender();
    queue.turnBack("gone");
    const dispatch = await sendHelloTo(queue);
    const firstRun = runTriggers();
    await vi.waitFor(() => expect(queue.attemptCount()).toBe(1));
    await firstRun.stop();

    queue.takeAgain();
    runTriggers();
    await vi.waitFor(async () => expect(await deliveredDispatchesIn(queryable)).toEqual([dispatch]));
  });
});
