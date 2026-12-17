import { once } from "node:events";
import { createServer } from "node:http";
import { connect } from "node:net";
import { setImmediate } from "node:timers/promises";
import type { Channel, ChannelService } from "@estoc/channel";
import { recordEventsOf } from "@estoc/channel/conformance";
import { assert, describe, expect, it, onTestFinished } from "vitest";
import { WebSocket } from "ws";
import { socketChannel } from "../src/index.ts";
import { serveChannels } from "../src/node.ts";

async function startChannels(serviceOf: Parameters<typeof serveChannels>[1]) {
  const server = createServer((_, outgoing) => outgoing.writeHead(404).end());
  const channels = serveChannels(server, serviceOf);
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const address = server.address();
  assert(typeof address === "object" && address !== null);
  return { channels, url: `ws://127.0.0.1:${address.port}` };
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
    const { events } = recordEventsOf(channel);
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
    const receiver = recordEventsOf(socketChannel(socket));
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

  it("closes the channel that a request opened once what serves it is done with it", async () => {
    const { url } = await startChannels(() => async (channel) => channel.send(Uint8Array.of(1)));
    const receiver = recordEventsOf(socketChannel(openSocket(url)));
    await receiver.isToldOfClose;
    expect(receiver.events).toEqual([1, "closed"]);
  });

  it("waits for a service that closes it before first waiting, and tells that service of the close", async () => {
    const service = Promise.withResolvers<void>();
    const serviceIsToldOfClose = Promise.withResolvers<void>();
    let isClosed = false;
    const started = await startChannels(() => (channel) => {
      channel.receive(() => {}, serviceIsToldOfClose.resolve);
      started.channels.close().then(() => {
        isClosed = true;
      });
      return service.promise;
    });
    openSocket(started.url);
    await serviceIsToldOfClose.promise;
    await setImmediate();
    expect(isClosed).toBe(false);
    service.resolve();
    await expect.poll(() => isClosed).toBe(true);
  });

  it("refuses with 503 each request that comes from when it closes, and asks for what serves none of them", async () => {
    const service = Promise.withResolvers<void>();
    const askedFor: (string | undefined)[] = [];
    const { channels, url } = await startChannels(({ url }) => {
      askedFor.push(url);
      return url === "/served" ? () => service.promise : 404;
    });
    await once(openSocket(`${url}/served`), "open");
    const close = channels.close();
    await expect(once(openSocket(`${url}/absent`), "open")).rejects.toThrow("Unexpected server response: 503");
    service.resolve();
    await close;
    await expect(once(openSocket(`${url}/absent`), "open")).rejects.toThrow("Unexpected server response: 503");
    await expect(once(openSocket(`${url}/served`), "open")).rejects.toThrow("Unexpected server response: 503");
    expect(askedFor).toEqual(["/served"]);
  });

  it("has what it waited to be given for a request serve the channel that the request opens", async () => {
    const { url } = await startChannels(async () => {
      await setImmediate();
      return answerEachWithItsSuccessor;
    });
    const channel = socketChannel(openSocket(url));
    const { events } = recordEventsOf(channel);
    channel.send(Uint8Array.of(1));
    await expect.poll(() => events).toEqual([2]);
  });

  it("refuses a request with the status it waited to be given for it", async () => {
    const { url } = await startChannels(async () => {
      await setImmediate();
      return 404;
    });
    await expect(once(openSocket(url), "open")).rejects.toThrow("Unexpected server response: 404");
  });

  it("refuses with 503 a request that it was waiting to be given the service of when it closed, and has that service serve no channel", async () => {
    let hasServedChannel = false;
    const service = Promise.withResolvers<ChannelService>();
    const isAsked = Promise.withResolvers<void>();
    const { channels, url } = await startChannels(() => {
      isAsked.resolve();
      return service.promise;
    });
    const open = once(openSocket(url), "open");
    await isAsked.promise;
    await channels.close();
    service.resolve(async () => {
      hasServedChannel = true;
    });
    await expect(open).rejects.toThrow("Unexpected server response: 503");
    expect(hasServedChannel).toBe(false);
  });

  it("serves the requests after one whose connection reset while it waited to be given the service of it", async () => {
    const service = Promise.withResolvers<ChannelService>();
    const isAsked = Promise.withResolvers<void>();
    const { url } = await startChannels(({ url, socket }) => {
      if (url !== "/reset") return answerEachWithItsSuccessor;
      socket.once("close", () => service.resolve(answerEachWithItsSuccessor));
      isAsked.resolve();
      return service.promise;
    });
    const { hostname, port } = new URL(url);
    const connection = connect(Number(port), hostname);
    onTestFinished(() => void connection.destroy());
    await once(connection, "connect");
    connection.write(
      "GET /reset HTTP/1.1\r\nhost: service\r\nconnection: upgrade\r\nupgrade: websocket\r\n" +
        "sec-websocket-version: 13\r\nsec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n",
    );
    await isAsked.promise;
    connection.resetAndDestroy();
    await service.promise;
    const channel = socketChannel(openSocket(url));
    const { events } = recordEventsOf(channel);
    channel.send(Uint8Array.of(1));
    await expect.poll(() => events).toEqual([2]);
  });

  it("refuses with 503 a request that it was asking about when it closed, and has what it is given for that request serve no channel", async () => {
    let hasServedChannel = false;
    const started = await startChannels(() => {
      started.channels.close();
      return async () => {
        hasServedChannel = true;
      };
    });
    await expect(once(openSocket(started.url), "open")).rejects.toThrow("Unexpected server response: 503");
    expect(hasServedChannel).toBe(false);
  });
});
