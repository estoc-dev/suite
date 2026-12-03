import { Agent, request } from "node:http";
import { recordEventsOf } from "@estoc/channel/conformance";
import { socketChannel } from "@estoc/websocket";
import type { ChannelService } from "@estoc/websocket/node";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { readBody } from "../src/http.ts";
import { serve } from "../src/node.ts";

async function startServer(channelServiceAt: (pathname: string) => Promise<ChannelService | undefined>) {
  const server = await serve(
    {
      async fetch(request) {
        const { pathname } = new URL(request.url);
        if (pathname === "/throw") throw new Error("the handler throws");
        if (pathname === "/unread") return new Response(null, { status: 404 });
        const body = await readBody(request.body, 1024);
        return new Response(body === undefined ? null : `${body.length}`, { status: body === undefined ? 413 : 200 });
      },
      channelServiceAt,
    },
    0,
  );
  onTestFinished(() => server.close());
  return server;
}

const servingNoChannel = async () => undefined;

function oneAtATime() {
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  onTestFinished(() => agent.destroy());
  return {
    post: (url: string, body: Uint8Array) =>
      new Promise<{ status: number; text: string }>((resolve, reject) => {
        const outgoing = request(url, { method: "POST", agent }, async (incoming) => {
          let text = "";
          for await (const chunk of incoming.setEncoding("utf8")) text += chunk;
          resolve({ status: incoming.statusCode ?? 0, text });
        });
        outgoing.on("error", reject).end(body);
      }),
  };
}

function statusOfUpgradeAt(url: string): Promise<number | undefined> {
  const headers = {
    connection: "upgrade",
    upgrade: "websocket",
    "sec-websocket-version": "13",
    "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
  };
  return new Promise((resolve, reject) => {
    request(url, { headers }, (incoming) => resolve(incoming.resume().statusCode))
      .on("upgrade", (incoming, socket) => {
        socket.destroy();
        resolve(incoming.statusCode);
      })
      .on("error", reject)
      .end();
  });
}

function sendEachBack(channel: Parameters<ChannelService>[0]): Promise<void> {
  return new Promise((resolve) => {
    channel.receive((message) => channel.send(Uint8Array.from(message)), resolve);
  });
}

describe("serve", () => {
  it.each([
    ["reads no more of its body than a limit", "/", 413],
    ["does not read its body", "/unread", 404],
  ])(
    "answers a request whose handler %s, and reads the rest, which the client's next request waits for",
    async (_, path, status) => {
      const { origin } = await startServer(servingNoChannel);
      const client = oneAtATime();
      expect(await client.post(`${origin}${path}`, new Uint8Array(4 * 1024 * 1024))).toMatchObject({ status });
      expect(await client.post(`${origin}/`, new Uint8Array(3))).toEqual({ status: 200, text: "3" });
    },
  );

  it("serves at the address it is given", async () => {
    const server = await serve(
      { fetch: async (request) => new Response(new URL(request.url).host), channelServiceAt: servingNoChannel },
      0,
      "::1",
    );
    onTestFinished(() => server.close());
    expect(server.origin).toMatch(/^http:\/\/\[::1\]:\d+$/);
    expect(await (await fetch(server.origin)).text()).toBe(new URL(server.origin).host);
  });

  it("answers 500 when the handler throws", async () => {
    const { origin } = await startServer(servingNoChannel);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => error.mockRestore());
    expect(await oneAtATime().post(`${origin}/throw`, new Uint8Array(3))).toMatchObject({ status: 500 });
    expect(error).toHaveBeenCalledWith(new Error("the handler throws"));
  });

  it("has what it is given for a path serve the channel that a request at that path opens", async () => {
    const { origin } = await startServer(async (pathname) => (pathname === "/served" ? sendEachBack : undefined));
    const channel = socketChannel(new WebSocket(`${origin}/served?ignored`));
    onTestFinished(() => channel.close());
    const { events } = recordEventsOf(channel);
    channel.send(Uint8Array.of(1));
    await expect.poll(() => events).toEqual([1]);
  });

  it("refuses with 404 a request to open a channel at a path that it is given nothing for", async () => {
    const { origin } = await startServer(servingNoChannel);
    expect(await statusOfUpgradeAt(`${origin}/absent`)).toBe(404);
  });

  it("refuses with 500 a request to open a channel when what it asks for the path throws", async () => {
    const { origin } = await startServer(async () => {
      throw new Error("the handler throws");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => error.mockRestore());
    expect(await statusOfUpgradeAt(origin)).toBe(500);
    expect(error).toHaveBeenCalledWith(new Error("the handler throws"));
  });

  it("closes each channel that is open when it closes, and is closed only once what serves each is done with it", async () => {
    const service = Promise.withResolvers<void>();
    const server = await startServer(async () => () => service.promise);
    const socket = new WebSocket(server.origin);
    const receiver = recordEventsOf(socketChannel(socket));
    await new Promise((resolve) => socket.addEventListener("open", resolve));
    let isClosed = false;
    const close = server.close().then(() => {
      isClosed = true;
    });
    await receiver.isToldOfClose;
    expect(isClosed).toBe(false);
    service.resolve();
    await close;
  });
});
