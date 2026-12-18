import { once } from "node:events";
import { setImmediate } from "node:timers/promises";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { type ChannelEnds, describeChannel, recordEventsOf } from "../src/conformance.ts";
import {
  answerCalls,
  answerTo,
  Caller,
  type Carrier,
  type Channel,
  type ChannelService,
  channelClosingOnAbort,
  channelOver,
  portChannel,
  ServingWorker,
  serveFrameChannels,
  serveWorkerChannels,
} from "../src/index.ts";
import { halfCall, thirdCall } from "./call-kinds.ts";

const halfAnswer = answerTo(halfCall, async ({ dividend }) => ({ half: dividend / 2 }));

function carrierKeepingWhatItIsGiven() {
  const sentBytes: number[] = [];
  let tellOfClose = () => {};
  const carrier: Carrier = {
    send: (message) => sentBytes.push(...message),
    close() {},
    listen(_, onClose) {
      tellOfClose = onClose;
    },
  };
  return { carrier, sentBytes, tellOfClose: () => tellOfClose() };
}

describe("a channel over a carrier", () => {
  it("gives the carrier nothing to send once its end closed", () => {
    const { carrier, sentBytes } = carrierKeepingWhatItIsGiven();
    const channel = channelOver(carrier);
    channel.send(Uint8Array.of(1));
    channel.close();
    channel.send(Uint8Array.of(2));
    expect(sentBytes).toEqual([1]);
  });

  it("gives the carrier nothing to send once the carrier told it that the other end closed", () => {
    const { carrier, sentBytes, tellOfClose } = carrierKeepingWhatItIsGiven();
    const channel = channelOver(carrier);
    channel.send(Uint8Array.of(1));
    tellOfClose();
    channel.send(Uint8Array.of(2));
    expect(sentBytes).toEqual([1]);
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

const thirdAnswer = answerTo(thirdCall, async ({ dividend }) => ({ third: dividend / 3 }));

function workerServing(services: Parameters<typeof serveWorkerChannels>[1]) {
  const scope = new EventTarget();
  serveWorkerChannels(scope, services);
  const terminate = vi.fn();
  const madeWorker = Object.assign(new EventTarget(), {
    postMessage: (data: unknown) => scope.dispatchEvent(new MessageEvent("message", { data })),
    terminate,
  });
  const worker = new ServingWorker(madeWorker);
  onTestFinished(() => worker.terminate());
  return { worker, terminate, giveError: () => madeWorker.dispatchEvent(new Event("error")) };
}

function channelTo(worker: ServingWorker, name: string): Channel {
  const channel = worker.channelNamed(name);
  onTestFinished(() => channel.close());
  return channel;
}

const waitingService = () => Promise.withResolvers<void>().promise;

/** why: a channel with no receiver tells nobody what has arrived at it, and its port does. */
function pagePortsOfChannelsOpenedFromHere(): MessagePort[] {
  const pagePorts: MessagePort[] = [];
  vi.stubGlobal(
    "MessageChannel",
    class extends MessageChannel {
      constructor() {
        super();
        pagePorts.push(this.port1);
      }
    },
  );
  onTestFinished(() => void vi.unstubAllGlobals());
  return pagePorts;
}

describeChannel("a port, under a signal that does not abort", () => {
  const ends = portEnds();
  const { signal } = new AbortController();
  return { ...ends, near: channelClosingOnAbort(ends.near, signal), far: channelClosingOnAbort(ends.far, signal) };
});

describe("a channel closing on abort", () => {
  it("tells the receiver of each end of the close once its signal aborts", async () => {
    const { near, far } = portEnds();
    const controller = new AbortController();
    const nearReceiver = recordEventsOf(channelClosingOnAbort(near, controller.signal));
    const farReceiver = recordEventsOf(far);
    controller.abort();
    await farReceiver.isToldOfClose;
    expect(nearReceiver.events).toEqual(["closed"]);
    expect(farReceiver.events).toEqual(["closed"]);
  });

  it("is closed from the first under a signal that had aborted", async () => {
    const { near, far } = portEnds();
    const farReceiver = recordEventsOf(far);
    const nearReceiver = recordEventsOf(channelClosingOnAbort(near, AbortSignal.abort()));
    await farReceiver.isToldOfClose;
    expect(nearReceiver.events).toEqual(["closed"]);
  });

  it("listens to its signal no more once the other end closed", async () => {
    const { near, far } = portEnds();
    const { signal } = new AbortController();
    const listen = vi.spyOn(signal, "addEventListener");
    const listenNoMore = vi.spyOn(signal, "removeEventListener");
    const nearReceiver = recordEventsOf(channelClosingOnAbort(near, signal));
    far.close();
    await nearReceiver.isToldOfClose;
    expect(listenNoMore).toHaveBeenCalledWith("abort", listen.mock.calls[0]?.[1]);
  });
});

describe("the channel to a worker", () => {
  it("carries the calls of a caller to the service that the worker has for its name", async () => {
    const { worker } = workerServing([
      ["halves", (channel) => answerCalls(channel, [halfAnswer])],
      ["thirds", (channel) => answerCalls(channel, [thirdAnswer])],
    ]);
    const [halves, thirds] = [new Caller(channelTo(worker, "halves")), new Caller(channelTo(worker, "thirds"))];
    expect((await thirds.call(thirdCall, () => ({ dividend: 6 }))).result).toEqual({ third: 2 });
    expect((await halves.call(halfCall, () => ({ dividend: 6 }))).result).toEqual({ half: 3 });
    await expect(halves.call(thirdCall, () => ({ dividend: 6 }))).rejects.toThrow(
      `no call takes parameters written to ${thirdCall.parameters.link}`,
    );
  });

  it("closes where the worker has no service for its name, which fails the calls made before", async () => {
    const { worker } = workerServing([["halves", (channel) => answerCalls(channel, [halfAnswer])]]);
    const call = new Caller(channelTo(worker, "thirds")).call(halfCall, () => ({ dividend: 4 }));
    await expect(call).rejects.toThrow("the channel closed before the reply");
  });

  it("closes once the service that the worker has for its name ends", async () => {
    const service = Promise.withResolvers<void>();
    const { worker } = workerServing([["halves", () => service.promise]]);
    const { events } = recordEventsOf(channelTo(worker, "halves"));
    await setImmediate();
    expect(events).toEqual([]);
    service.resolve();
    await expect.poll(() => events).toEqual(["closed"]);
  });

  it("closes once the worker gives an error, which fails the calls made before", async () => {
    const { worker, giveError } = workerServing([["halves", waitingService]]);
    const call = new Caller(worker.channelNamed("halves")).call(halfCall, () => ({ dividend: 4 }));
    giveError();
    await expect(call).rejects.toThrow("the channel closed before the reply");
  });

  it("tells a caller that is made after the worker gave an error that it is closed", async () => {
    const { worker, giveError } = workerServing([["halves", waitingService]]);
    const channel = worker.channelNamed("halves");
    giveError();
    await setImmediate();
    await expect(new Caller(channel).call(halfCall, () => ({ dividend: 4 }))).rejects.toThrow("the channel is closed");
  });

  it("closes by itself where it is opened after the worker gave an error", async () => {
    const { worker, giveError } = workerServing([["halves", (channel) => answerCalls(channel, [halfAnswer])]]);
    const firstCall = new Caller(worker.channelNamed("halves")).call(halfCall, () => ({ dividend: 4 }));
    giveError();
    await expect(firstCall).rejects.toThrow("the channel closed before the reply");
    const { events, isToldOfClose } = recordEventsOf(worker.channelNamed("halves"));
    await isToldOfClose;
    expect(events).toEqual(["closed"]);
  });

  it("gives a receiver that comes after the worker gave an error what had arrived from its service, whether or not the service had ended, and then tells it", async () => {
    const pagePorts = pagePortsOfChannelsOpenedFromHere();
    const { worker, giveError } = workerServing([
      ["sevens that end", async (channel) => channel.send(Uint8Array.of(7))],
      [
        "sevens that wait",
        (channel) => {
          channel.send(Uint8Array.of(7));
          return waitingService();
        },
      ],
    ]);
    const [ofEndedService, ofWaitingService] = [
      worker.channelNamed("sevens that end"),
      worker.channelNamed("sevens that wait"),
    ];
    await Promise.all(pagePorts.map((port) => once(port, "message")));
    giveError();
    await setImmediate();
    expect(recordEventsOf(ofEndedService).events).toEqual([7, "closed"]);
    expect(recordEventsOf(ofWaitingService).events).toEqual([7, "closed"]);
  });
});

describe("a serving worker", () => {
  it("terminates the worker that it was made with once that gives an error", () => {
    const { terminate, giveError } = workerServing([]);
    expect(terminate).not.toHaveBeenCalled();
    giveError();
    expect(terminate).toHaveBeenCalledOnce();
  });

  it("tells the receiver of each channel of its close when it is terminated, and that of one opened after", async () => {
    const { worker, terminate } = workerServing([["halves", waitingService]]);
    const openChannel = recordEventsOf(worker.channelNamed("halves"));
    worker.terminate();
    expect(terminate).toHaveBeenCalledOnce();
    await openChannel.isToldOfClose;
    await recordEventsOf(worker.channelNamed("halves")).isToldOfClose;
  });

  it("tells the receiver of a channel of its close when it is terminated, though that of one opened before throws as it is told", async () => {
    const { worker } = workerServing([["halves", waitingService]]);
    const unhandledRejections: unknown[] = [];
    const keep = (reason: unknown) => unhandledRejections.push(reason);
    process.on("unhandledRejection", keep);
    onTestFinished(() => void process.off("unhandledRejection", keep));
    const failure = new Error("the receiver failed as it was told");
    worker.channelNamed("halves").receive(
      () => {},
      () => {
        throw failure;
      },
    );
    const call = expect(
      new Caller(worker.channelNamed("halves")).call(halfCall, () => ({ dividend: 4 })),
    ).rejects.toThrow("the channel closed before the reply");
    worker.terminate();
    await call;
    await setImmediate();
    expect(unhandledRejections).toEqual([failure]);
  });
});

describe("a frame that serves channels", () => {
  function frameServing(service: ChannelService) {
    const parent = new EventTarget();
    const scope = Object.assign(new EventTarget(), { parent });
    serveFrameChannels(scope, [["halves", service]]);
    return {
      parent,
      give: (documentPort: MessagePort, source: EventTarget) =>
        scope.dispatchEvent(Object.assign(new Event("message"), { data: documentPort, source })),
    };
  }

  function sendNamedPort(pagePort: MessagePort): void {
    const [, port] = ports();
    pagePort.postMessage({ name: "halves", port }, [port]);
  }

  it("serves the named ports that come by the port that the page that holds it sent", async () => {
    const service = vi.fn(waitingService);
    const { parent, give } = frameServing(service);
    const [pagePort, documentPort] = ports();
    give(documentPort, parent);
    sendNamedPort(pagePort);
    await vi.waitFor(() => expect(service).toHaveBeenCalledOnce());
  });

  it("serves none that come by a port that another window sent", async () => {
    const service = vi.fn(waitingService);
    const { give } = frameServing(service);
    const [pagePort, documentPort] = ports();
    give(documentPort, new EventTarget());
    const arrival = once(documentPort, "message");
    documentPort.start();
    sendNamedPort(pagePort);
    await arrival;
    expect(service).not.toHaveBeenCalled();
  });
});
