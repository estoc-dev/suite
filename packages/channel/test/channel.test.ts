import { once } from "node:events";
import { describe, expect, it, onTestFinished } from "vitest";
import { type ChannelEnds, describeChannel, recordEventsOf } from "../src/conformance.ts";
import { answerCalls, answerTo, Caller, type Carrier, channelOver, portChannel, workerChannel } from "../src/index.ts";
import { halfCall } from "./fixtures.ts";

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

function workerTaking(take: (port: MessagePort) => void) {
  return Object.assign(new EventTarget(), { postMessage: (port: MessagePort) => take(port) });
}

describe("the channel to a worker", () => {
  it("carries the calls of a caller to what the worker answers them with on the port", async () => {
    const worker = workerTaking((port) => answerCalls(portChannel(port), [halfAnswer]));
    const channel = workerChannel(worker);
    expect(await new Caller(channel).call(halfCall, { of: 4 })).toEqual({ half: 2 });
    channel.close();
  });

  it("closes once the worker gives an error, which fails the calls made before", async () => {
    const worker = workerTaking(() => {});
    const call = new Caller(workerChannel(worker)).call(halfCall, { of: 4 });
    worker.dispatchEvent(new Event("error"));
    await expect(call).rejects.toThrow("the channel closed before the reply");
  });

  it("tells a caller that is made after the worker gave an error that it is closed", async () => {
    const worker = workerTaking(() => {});
    const channel = workerChannel(worker);
    worker.dispatchEvent(new Event("error"));
    await expect(new Caller(channel).call(halfCall, { of: 4 })).rejects.toThrow("the channel is closed");
  });
});
