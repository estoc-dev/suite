import { once } from "node:events";
import { setImmediate } from "node:timers/promises";
import { describe, expect, it, onTestFinished } from "vitest";
import { type ChannelEnds, describeChannel, recordEventsOf } from "../src/conformance.ts";
import {
  answerCalls,
  answerTo,
  Caller,
  type Carrier,
  type Channel,
  channelOver,
  portChannel,
  serveWorkerChannels,
  workerChannel,
} from "../src/index.ts";
import { halfCall, thirdCall } from "./fixtures.ts";

const halfAnswer = answerTo(halfCall, async ({ of }) => ({ half: of / 2 }));

function carrierKeepingWhatItIsGiven() {
  const sent: number[] = [];
  let tellOfClose = () => {};
  const carrier: Carrier = {
    send: (message) => sent.push(...message),
    close() {},
    listen(_, onClose) {
      tellOfClose = onClose;
    },
  };
  return { carrier, sent, tellOfClose: () => tellOfClose() };
}

describe("a channel over a carrier", () => {
  it("gives the carrier nothing to send once its end closed", () => {
    const { carrier, sent } = carrierKeepingWhatItIsGiven();
    const channel = channelOver(carrier);
    channel.send(Uint8Array.of(1));
    channel.close();
    channel.send(Uint8Array.of(2));
    expect(sent).toEqual([1]);
  });

  it("gives the carrier nothing to send once the carrier told it that the other end closed", () => {
    const { carrier, sent, tellOfClose } = carrierKeepingWhatItIsGiven();
    const channel = channelOver(carrier);
    channel.send(Uint8Array.of(1));
    tellOfClose();
    channel.send(Uint8Array.of(2));
    expect(sent).toEqual([1]);
  });
});

function ports(): [MessagePort, MessagePort] {
  const { port1, port2 } = new MessageChannel();
  onTestFinished(() => port1.close());
  return [port1, port2];
}

function portEnds(): ChannelEnds {
  const [nearPort, farPort] = ports();
  const far = portChannel(farPort);
  return {
    near: portChannel(nearPort),
    far,
    nextMessageAtFar: () => once(farPort, "message"),
    nextCloseAtFar: () => once(farPort, "close"),
  };
}

describeChannel("a port", portEnds);

describe("a channel over a port", () => {
  it("keeps for its receiver what arrives on a port that was started before the channel was made", async () => {
    const [nearPort, farPort] = ports();
    farPort.start();
    const far = portChannel(farPort);
    const arrival = once(farPort, "message");
    portChannel(nearPort).send(Uint8Array.of(1));
    await arrival;
    expect(recordEventsOf(far).events).toEqual([1]);
  });
});

const thirdAnswer = answerTo(thirdCall, async ({ of }) => ({ third: of / 3 }));

function workerServing(services: Parameters<typeof serveWorkerChannels>[1]) {
  const scope = new EventTarget();
  serveWorkerChannels(scope, services);
  return Object.assign(new EventTarget(), {
    postMessage: (data: unknown) => scope.dispatchEvent(new MessageEvent("message", { data })),
  });
}

function channelTo(worker: Parameters<typeof workerChannel>[0], name: string): Channel {
  const channel = workerChannel(worker, name);
  onTestFinished(() => channel.close());
  return channel;
}

describe("the channel to a worker", () => {
  it("carries the calls of a caller to the service that the worker has for its name", async () => {
    const worker = workerServing([
      ["halves", (channel) => answerCalls(channel, [halfAnswer])],
      ["thirds", (channel) => answerCalls(channel, [thirdAnswer])],
    ]);
    const [halves, thirds] = [new Caller(channelTo(worker, "halves")), new Caller(channelTo(worker, "thirds"))];
    expect(await thirds.call(thirdCall, { of: 6 })).toEqual({ third: 2 });
    expect(await halves.call(halfCall, { of: 6 })).toEqual({ half: 3 });
    await expect(halves.call(thirdCall, { of: 6 })).rejects.toThrow("there is no call named third");
  });

  it("closes where the worker has no service for its name, which fails the calls made before", async () => {
    const worker = workerServing([["halves", (channel) => answerCalls(channel, [halfAnswer])]]);
    const call = new Caller(channelTo(worker, "thirds")).call(halfCall, { of: 4 });
    await expect(call).rejects.toThrow("the channel closed before the reply");
  });

  it("closes once the service that the worker has for its name ends", async () => {
    const service = Promise.withResolvers<void>();
    const worker = workerServing([["halves", () => service.promise]]);
    const { events } = recordEventsOf(channelTo(worker, "halves"));
    await setImmediate();
    expect(events).toEqual([]);
    service.resolve();
    await expect.poll(() => events).toEqual(["closed"]);
  });

  it("closes once the worker gives an error, which fails the calls made before", async () => {
    const worker = workerServing([["halves", () => Promise.withResolvers<void>().promise]]);
    const call = new Caller(workerChannel(worker, "halves")).call(halfCall, { of: 4 });
    worker.dispatchEvent(new Event("error"));
    await expect(call).rejects.toThrow("the channel closed before the reply");
  });

  it("tells a caller that is made after the worker gave an error that it is closed", async () => {
    const worker = workerServing([["halves", () => Promise.withResolvers<void>().promise]]);
    const channel = workerChannel(worker, "halves");
    worker.dispatchEvent(new Event("error"));
    await expect(new Caller(channel).call(halfCall, { of: 4 })).rejects.toThrow("the channel is closed");
  });
});
