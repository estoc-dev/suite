import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { Channel } from "@estoc/channel";
import { receiverOf } from "@estoc/channel/conformance";
import { describe, expect, it, onTestFinished } from "vitest";
import { WebSocket } from "ws";
import { socketChannel } from "../src/index.ts";
import { serveChannels } from "../src/node.ts";

async function startChannels(serviceOf: (request: IncomingMessage) => number | ((channel: Channel) => Promise<void>)) {
  const server = createServer((_, outgoing) => outgoing.writeHead(404).end());
  const channels = serveChannels(server, serviceOf);
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  return { channels, url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

function openSocket(url: string): WebSocket {
  const socket = new WebSocket(url);
  onTestFinished(() => socket.terminate());
  return socket;
}

/** why: the bytes come back one higher, so that what a test reads is what this end sent and not its own. */
function answerEachWithItsSuccessor(channel: Channel): Promise<void> {
  return new Promise((resolve) => {
    channel.receive((message) => channel.send(Uint8Array.from(message, (byte) => byte + 1)), resolve);
  });
}

describe("serveChannels", () => {
  it("has what it is given for a request serve the channel that the request opens", async () => {
    const { url } = await startChannels(({ url }) => (url === "/served" ? answerEachWithItsSuccessor : 404));
    const channel = socketChannel(openSocket(`${url}/served`));
    const { events } = receiverOf(channel);
    channel.send(Uint8Array.of(1));
    await expect.poll(() => events).toEqual([2]);
  });

  it("refuses a request with the status it is given for it", async () => {
    const { url } = await startChannels(({ url }) => (url === "/served" ? answerEachWithItsSuccessor : 404));
    await expect(once(openSocket(`${url}/absent`), "open")).rejects.toThrow("Unexpected server response: 404");
  });

  it("closes each channel that is open when it closes, and is closed only once what serves each is done with it", async () => {
    const service = Promise.withResolvers<void>();
    const serviceIsToldOfClose = Promise.withResolvers<void>();
    const { channels, url } = await startChannels(() => (channel) => {
      channel.receive(() => {}, serviceIsToldOfClose.resolve);
      return service.promise;
    });
    const socket = openSocket(url);
    const receiver = receiverOf(socketChannel(socket));
    await once(socket, "open");
    let isClosed = false;
    const close = channels.close().then(() => {
      isClosed = true;
    });
    await Promise.all([serviceIsToldOfClose.promise, receiver.isToldOfClose]);
    expect(isClosed).toBe(false);
    service.resolve();
    await close;
  });

  it("refuses with 503 a request that comes once it closed", async () => {
    const { channels, url } = await startChannels(() => answerEachWithItsSuccessor);
    await channels.close();
    await expect(once(openSocket(url), "open")).rejects.toThrow("Unexpected server response: 503");
  });
});
