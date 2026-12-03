import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { setImmediate } from "node:timers/promises";
import { describe, expect, it, onTestFinished } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import {
  answerCalls,
  answerTo,
  Caller,
  type Channel,
  portChannel,
  socketChannel,
  workerChannel,
} from "../src/index.ts";
import { halfCall } from "./fixtures.ts";

const halfAnswer = answerTo(halfCall, async ({ of }) => ({ half: of / 2 }));

async function startSockets(isTaking = true): Promise<{ sockets: WebSocketServer; url: string }> {
  const sockets = new WebSocketServer({ host: "127.0.0.1", port: 0, verifyClient: () => isTaking });
  onTestFinished(() => {
    for (const peer of sockets.clients) peer.terminate();
    sockets.close();
  });
  await once(sockets, "listening");
  return { sockets, url: `ws://127.0.0.1:${(sockets.address() as AddressInfo).port}` };
}

function openSocket(url: string): WebSocket {
  const socket = new WebSocket(url);
  onTestFinished(() => socket.terminate());
  return socket;
}

interface Ends {
  readonly near: Channel;
  readonly far: Channel;
  nextMessageAtFar(): Promise<unknown>;
  nextCloseAtFar(): Promise<unknown>;
}

function ports(): [MessagePort, MessagePort] {
  const { port1, port2 } = new MessageChannel();
  onTestFinished(() => port1.close());
  return [port1, port2];
}

function portEnds(): Ends {
  const [nearPort, farPort] = ports();
  const far = portChannel(farPort);
  return {
    near: portChannel(nearPort),
    far,
    nextMessageAtFar: () => once(farPort, "message"),
    nextCloseAtFar: () => once(farPort, "close"),
  };
}

async function socketEnds(): Promise<Ends> {
  const { sockets, url } = await startSockets();
  const connection = once(sockets, "connection");
  const socket = openSocket(url);
  const near = socketChannel(socket);
  const [[peer]] = (await Promise.all([connection, once(socket, "open")])) as [[WebSocket], unknown];
  return {
    near,
    far: socketChannel(peer),
    nextMessageAtFar: () => once(peer, "message"),
    nextCloseAtFar: () => once(peer, "close"),
  };
}

function receiverOf(channel: Channel) {
  const events: (number | "closed")[] = [];
  const close = Promise.withResolvers<void>();
  channel.receive(
    (message) => events.push(...message),
    () => {
      events.push("closed");
      close.resolve();
    },
  );
  return { events, isToldOfClose: close.promise };
}

describe.each([
  ["a port", portEnds],
  ["a socket", socketEnds],
])("a channel over %s", (_, ends) => {
  it("gives the receiver of the other end each message whole, in the order sent", async () => {
    const { near, far } = await ends();
    const messages: Uint8Array[] = [];
    far.receive(
      (message) => messages.push(message),
      () => {},
    );
    near.send(Uint8Array.of(1));
    near.send(new Uint8Array(100_000).fill(2));
    near.send(new Uint8Array());
    await expect.poll(() => messages.length).toBe(3);
    expect(messages).toEqual([Uint8Array.of(1), new Uint8Array(100_000).fill(2), new Uint8Array()]);
  });

  it("keeps for its receiver what arrives before it is given one", async () => {
    const { near, far, nextMessageAtFar } = await ends();
    const arrival = nextMessageAtFar();
    near.send(Uint8Array.of(1));
    await arrival;
    near.send(Uint8Array.of(2));
    const { events } = receiverOf(far);
    await expect.poll(() => events).toEqual([1, 2]);
  });

  it("gives a receiver that comes after the other end closed what waited for it, and then tells it", async () => {
    const { near, far, nextCloseAtFar } = await ends();
    const close = nextCloseAtFar();
    near.send(Uint8Array.of(1));
    near.send(Uint8Array.of(2));
    near.close();
    await close;
    expect(receiverOf(far).events).toEqual([1, 2, "closed"]);
  });

  it("gives a receiver that comes after its end closed none of what waited for it", async () => {
    const { near, far, nextMessageAtFar } = await ends();
    const arrival = nextMessageAtFar();
    near.send(Uint8Array.of(1));
    await arrival;
    far.close();
    expect(receiverOf(far).events).toEqual(["closed"]);
  });

  it("gives a receiver that closes its end no more of what waited for it", async () => {
    const { near, far, nextMessageAtFar } = await ends();
    const firstArrival = nextMessageAtFar();
    near.send(Uint8Array.of(1));
    await firstArrival;
    const secondArrival = nextMessageAtFar();
    near.send(Uint8Array.of(2));
    await secondArrival;
    const events: (number | "closed")[] = [];
    far.receive(
      (message) => {
        events.push(...message);
        far.close();
      },
      () => events.push("closed"),
    );
    expect(events).toEqual([1, "closed"]);
  });

  it.each(["near", "far"] as const)("tells the receiver of each end once when the %s end closes", async (closing) => {
    const { near, far } = await ends();
    const nearReceiver = receiverOf(near);
    const farReceiver = receiverOf(far);
    ({ near, far })[closing].close();
    await Promise.all([nearReceiver.isToldOfClose, farReceiver.isToldOfClose]);
    await setImmediate();
    expect(nearReceiver.events).toEqual(["closed"]);
    expect(farReceiver.events).toEqual(["closed"]);
  });

  it("tells its receiver at once when its end closes, and gives it nothing that arrives later", async () => {
    const { near, far } = await ends();
    const nearReceiver = receiverOf(near);
    const farReceiver = receiverOf(far);
    far.close();
    expect(farReceiver.events).toEqual(["closed"]);
    near.send(Uint8Array.of(1));
    await nearReceiver.isToldOfClose;
    await setImmediate();
    expect(farReceiver.events).toEqual(["closed"]);
  });

  it("gives its receiver no message after telling it that the channel closed", async () => {
    const { near, far } = await ends();
    const nearReceiver = receiverOf(near);
    const events: (number | "closed")[] = [];
    const farClose = Promise.withResolvers<void>();
    far.receive(
      (message) => {
        events.push(...message);
        far.close();
      },
      () => {
        events.push("closed");
        farClose.resolve();
      },
    );
    near.send(Uint8Array.of(1));
    near.send(Uint8Array.of(2));
    await Promise.all([nearReceiver.isToldOfClose, farClose.promise]);
    await setImmediate();
    expect(events.at(-1)).toBe("closed");
  });

  it("drops what it is given to send once it is closed", async () => {
    const { near, far } = await ends();
    const nearReceiver = receiverOf(near);
    const farReceiver = receiverOf(far);
    near.close();
    near.send(Uint8Array.of(1));
    await Promise.all([nearReceiver.isToldOfClose, farReceiver.isToldOfClose]);
    near.send(Uint8Array.of(2));
    await setImmediate();
    expect(farReceiver.events).toEqual(["closed"]);
  });
});

describe("a channel over a port", () => {
  it("keeps for its receiver what arrives on a port that was started before the channel was made", async () => {
    const [nearPort, farPort] = ports();
    farPort.start();
    const far = portChannel(farPort);
    const arrival = once(farPort, "message");
    portChannel(nearPort).send(Uint8Array.of(1));
    await arrival;
    expect(receiverOf(far).events).toEqual([1]);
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

describe("a channel over a socket", () => {
  it("sends what it is given before the socket opens once it opens", async () => {
    const { sockets, url } = await startSockets();
    sockets.on("connection", (peer) => answerCalls(socketChannel(peer), [halfAnswer]));
    const caller = new Caller(socketChannel(openSocket(url)));
    expect(await caller.call(halfCall, { of: 4 })).toEqual({ half: 2 });
  });

  it("closes when the socket is refused, which fails the calls made before", async () => {
    const { url } = await startSockets(false);
    const caller = new Caller(socketChannel(openSocket(url)));
    await expect(caller.call(halfCall, { of: 4 })).rejects.toThrow("the channel closed before the reply");
  });

  it("tells a caller that is made after the socket closed that it is closed", async () => {
    const { url } = await startSockets();
    const socket = openSocket(url);
    await once(socket, "open");
    socket.close();
    await once(socket, "close");
    await expect(new Caller(socketChannel(socket)).call(halfCall, { of: 4 })).rejects.toThrow("the channel is closed");
  });

  it("delivers queued messages before messages sent by an earlier open listener", async () => {
    const { sockets, url } = await startSockets();
    const receivedBytes: number[] = [];
    sockets.on("connection", (peer) => peer.on("message", (data: Buffer) => receivedBytes.push(...data)));
    const socket = openSocket(url);
    socket.addEventListener("open", () => channel.send(Uint8Array.of(2)));
    const channel = socketChannel(socket);
    channel.send(Uint8Array.of(1));
    await expect.poll(() => receivedBytes).toEqual([1, 2]);
  });

  it("gives the socket the array it is given to send", () => {
    const sentMessages: Uint8Array[] = [];
    const channel = socketChannel({
      binaryType: "",
      readyState: 1,
      CONNECTING: 0,
      CLOSED: 3,
      send: (data) => sentMessages.push(data),
      close() {},
      addEventListener() {},
    });
    const message = Uint8Array.of(1);
    channel.send(message);
    expect(sentMessages[0]).toBe(message);
  });
});
