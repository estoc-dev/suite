import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { runInNewContext } from "node:vm";
import { type ChannelEnds, describeChannel, recordEventsOf } from "@estoc/channel/conformance";
import { describe, expect, it, onTestFinished } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { socketChannel } from "../src/index.ts";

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

async function socketEnds(): Promise<ChannelEnds> {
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

describeChannel("a socket", socketEnds);

describe("a channel over a socket", () => {
  it("sends what it is given before the socket opens once it opens", async () => {
    const { sockets, url } = await startSockets();
    const connection = once(sockets, "connection");
    socketChannel(openSocket(url)).send(Uint8Array.of(1));
    const [peer] = (await connection) as [WebSocket];
    const { events } = recordEventsOf(socketChannel(peer));
    await expect.poll(() => events).toEqual([1]);
  });

  it("tells its receiver that it closed when the socket is refused", async () => {
    const { url } = await startSockets(false);
    const receiver = recordEventsOf(socketChannel(openSocket(url)));
    await receiver.isToldOfClose;
    expect(receiver.events).toEqual(["closed"]);
  });

  it("tells a receiver that comes after the socket closed that it is closed", async () => {
    const { url } = await startSockets();
    const socket = openSocket(url);
    await once(socket, "open");
    socket.close();
    await once(socket, "close");
    expect(recordEventsOf(socketChannel(socket)).events).toEqual(["closed"]);
  });

  it.each(["text", "12", "-1"])(
    "closes when the socket brings the text %j, which its receiver is not given",
    async (text) => {
      const { sockets, url } = await startSockets();
      const connection = once(sockets, "connection");
      const receiver = recordEventsOf(socketChannel(openSocket(url)));
      const [peer] = (await connection) as [WebSocket];
      const isPeerClosed = once(peer, "close");
      peer.send(text);
      await receiver.isToldOfClose;
      await isPeerClosed;
      expect(receiver.events).toEqual(["closed"]);
    },
  );

  it("gives its receiver the bytes of an array buffer that another realm made", () => {
    let bring = (_event: { readonly data: unknown }) => {};
    const channel = socketChannel({
      binaryType: "",
      readyState: 1,
      CONNECTING: 0,
      CLOSED: 3,
      send() {},
      close() {},
      addEventListener(type: string, listener: (event: { readonly data: unknown }) => void) {
        if (type === "message") bring = listener;
      },
    });
    const { events } = recordEventsOf(channel);
    bring({ data: runInNewContext("Uint8Array.of(42).buffer") });
    expect(events).toEqual([42]);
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
