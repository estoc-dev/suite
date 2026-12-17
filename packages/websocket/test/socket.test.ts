import { once } from "node:events";
import { runInNewContext } from "node:vm";
import { type ChannelEnds, describeChannel, recordEventsOf } from "@estoc/channel/conformance";
import { assert, describe, expect, it, onTestFinished, vi } from "vitest";
import { type RawData, WebSocket, WebSocketServer } from "ws";
import { socketChannel, socketChannelClosingWithoutSigns } from "../src/index.ts";

async function startSockets(isTaking = true): Promise<{ sockets: WebSocketServer; url: string }> {
  const sockets = new WebSocketServer({ host: "127.0.0.1", port: 0, verifyClient: () => isTaking });
  onTestFinished(() => {
    for (const peer of sockets.clients) peer.terminate();
    sockets.close();
  });
  await once(sockets, "listening");
  const address = sockets.address();
  assert(typeof address === "object" && address !== null);
  return { sockets, url: `ws://127.0.0.1:${address.port}` };
}

const waitForPeer = (sockets: WebSocketServer) =>
  new Promise<WebSocket>((resolve) => sockets.once("connection", resolve));

function openSocket(url: string): WebSocket {
  const socket = new WebSocket(url);
  onTestFinished(() => socket.terminate());
  return socket;
}

async function socketEnds(nearChannelOf = socketChannel): Promise<ChannelEnds> {
  const { sockets, url } = await startSockets();
  const connection = waitForPeer(sockets);
  const socket = openSocket(url);
  const near = nearChannelOf(socket);
  const [peer] = await Promise.all([connection, once(socket, "open")]);
  return {
    near,
    far: socketChannel(peer),
    nextMessageAtFar: () => once(peer, "message"),
    nextCloseAtFar: () => once(peer, "close"),
  };
}

describeChannel("a socket", socketEnds);
describeChannel("a socket that closes without signs", () => socketEnds(socketChannelClosingWithoutSigns));

const SIGN_INTERVAL_MILLISECONDS = 30_000;

/** why: the time of the sign requests is advanced by hand, which a socket of `ws` does not wait for. */
function openFakeSocket(channelOf = socketChannelClosingWithoutSigns) {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const sentData: (Uint8Array | string)[] = [];
  let closeCount = 0;
  let bring = (_event: { readonly data: unknown }) => {};
  const channel = channelOf({
    binaryType: "",
    readyState: 1,
    CONNECTING: 0,
    CLOSED: 3,
    send: (data) => void sentData.push(data),
    close: () => void closeCount++,
    addEventListener(type: string, listener: (event: { readonly data: unknown }) => void) {
      if (type === "message") bring = listener;
    },
  });
  return { channel, sentData, closeCount: () => closeCount, bring: (data: unknown) => bring({ data }) };
}

describe("a channel over a socket", () => {
  it("sends what it is given before the socket opens once it opens", async () => {
    const { sockets, url } = await startSockets();
    const connection = waitForPeer(sockets);
    socketChannel(openSocket(url)).send(Uint8Array.of(1));
    const peer = await connection;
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
      const connection = waitForPeer(sockets);
      const receiver = recordEventsOf(socketChannel(openSocket(url)));
      const peer = await connection;
      const isPeerClosed = once(peer, "close");
      peer.send(text);
      await receiver.isToldOfClose;
      await isPeerClosed;
      expect(receiver.events).toEqual(["closed"]);
    },
  );

  it("answers a request for a sign with one, which its receiver is not given", async () => {
    const { sockets, url } = await startSockets();
    const connection = waitForPeer(sockets);
    const receiver = recordEventsOf(socketChannel(openSocket(url)));
    const peer = await connection;
    const answer = new Promise<[RawData, boolean]>((resolve) =>
      peer.once("message", (data, isBinary) => resolve([data, isBinary])),
    );
    peer.send("ping");
    const [data, isBinary] = await answer;
    expect([data.toString(), isBinary]).toEqual(["pong", false]);
    expect(receiver.events).toEqual([]);
  });

  it("asks for no sign, and stays open, where nothing arrives", () => {
    const { channel, sentData, closeCount } = openFakeSocket(socketChannel);
    const receiver = recordEventsOf(channel);
    vi.advanceTimersByTime(SIGN_INTERVAL_MILLISECONDS * 5);
    expect(sentData).toEqual([]);
    expect(receiver.events).toEqual([]);
    expect(closeCount()).toBe(0);
  });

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
    const sentMessages: (Uint8Array | string)[] = [];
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

describe("a channel over a socket that closes without signs", () => {
  it("asks the other end for a sign at each interval", () => {
    const { sentData, bring } = openFakeSocket();
    vi.advanceTimersByTime(SIGN_INTERVAL_MILLISECONDS);
    bring("pong");
    vi.advanceTimersByTime(SIGN_INTERVAL_MILLISECONDS);
    expect(sentData).toEqual(["ping", "ping"]);
  });

  it.each([
    ["a sign", "pong"],
    ["a request for a sign", "ping"],
    ["a message", Uint8Array.of(1).buffer],
  ])("stays open where %s arrived since it asked for a sign", (_, data) => {
    const { channel, closeCount, bring } = openFakeSocket();
    const receiver = recordEventsOf(channel);
    vi.advanceTimersByTime(SIGN_INTERVAL_MILLISECONDS);
    bring(data);
    vi.advanceTimersByTime(SIGN_INTERVAL_MILLISECONDS);
    expect(receiver.events).not.toContain("closed");
    expect(closeCount()).toBe(0);
  });

  it("closes, and asks no more, where nothing arrived since it asked for a sign", () => {
    const { channel, sentData, closeCount } = openFakeSocket();
    const receiver = recordEventsOf(channel);
    vi.advanceTimersByTime(SIGN_INTERVAL_MILLISECONDS * 5);
    expect(receiver.events).toEqual(["closed"]);
    expect(closeCount()).toBe(1);
    expect(sentData).toEqual(["ping"]);
  });

  it("asks for no sign once it is closed", () => {
    const { channel, sentData } = openFakeSocket();
    channel.close();
    vi.advanceTimersByTime(SIGN_INTERVAL_MILLISECONDS * 5);
    expect(sentData).toEqual([]);
  });

  it("asks for a sign only from when the socket opens", async () => {
    const { sockets, url } = await startSockets();
    const texts: string[] = [];
    sockets.on("connection", (peer) => peer.on("message", (data: Buffer) => texts.push(data.toString())));
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    onTestFinished(() => void vi.useRealTimers());
    const socket = openSocket(url);
    socketChannelClosingWithoutSigns(socket);
    vi.advanceTimersByTime(SIGN_INTERVAL_MILLISECONDS);
    await once(socket, "open");
    vi.advanceTimersByTime(SIGN_INTERVAL_MILLISECONDS);
    await expect.poll(() => texts).toEqual(["ping"]);
  });
});
