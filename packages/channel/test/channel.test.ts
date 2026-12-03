import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { describe, expect, it, onTestFinished } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { answerCalls, answerTo, Caller, portChannel, socketChannel, workerChannel } from "../src/index.ts";
import { channelEnds, halfCall } from "./fixtures.ts";

const halfAnswer = answerTo(halfCall, async ({ of }) => ({ half: of / 2 }));

function workerTaking(take: (port: MessagePort) => void) {
  return Object.assign(new EventTarget(), { postMessage: (port: MessagePort) => take(port) });
}

describe("a channel over a port", () => {
  it("drops what it is given to send once it is closed", () => {
    const [near] = channelEnds();
    near.close();
    near.send(Uint8Array.of(1));
  });
});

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

  it("drops what it is given to send once the socket closed", async () => {
    const { url } = await startSockets();
    const socket = openSocket(url);
    await once(socket, "open");
    socket.close();
    await once(socket, "close");
    socketChannel(socket).send(Uint8Array.of(1));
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
