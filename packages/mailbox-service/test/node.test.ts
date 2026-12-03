import { once } from "node:events";
import { Agent, request } from "node:http";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { readBody } from "../src/http.ts";
import { type Handler, serve } from "../src/node.ts";

const refuse: Handler["connect"] = async () => new Response(null, { status: 404 });

async function startServer(connect = refuse) {
  const server = await serve(
    {
      async fetch(request) {
        const { pathname } = new URL(request.url);
        if (pathname === "/throw") throw new Error("the handler throws");
        if (pathname === "/unread") return new Response(null, { status: 404 });
        const body = await readBody(request.body, 1024);
        return new Response(body === undefined ? null : `${body.length}`, { status: body === undefined ? 413 : 200 });
      },
      connect,
    },
    0,
  );
  onTestFinished(() => server.close());
  return server;
}

function openSocket(origin: string, path = "/") {
  const socket = new WebSocket(new URL(path, origin.replace("http", "ws")));
  socket.binaryType = "arraybuffer";
  onTestFinished(() => socket.close());
  return socket;
}

const eventOf = async <E extends Event>(socket: WebSocket, type: string) => (await once(socket, type))[0] as E;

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

describe("serve", () => {
  it.each([
    ["reads no more of its body than a limit", "/", 413],
    ["does not read its body", "/unread", 404],
  ])(
    "answers a request whose handler %s, and reads the rest, which the client's next request waits for",
    async (_, path, status) => {
      const { origin } = await startServer();
      const client = oneAtATime();
      expect(await client.post(`${origin}${path}`, new Uint8Array(4 * 1024 * 1024))).toMatchObject({ status });
      expect(await client.post(`${origin}/`, new Uint8Array(3))).toEqual({ status: 200, text: "3" });
    },
  );

  it("serves at the address it is given", async () => {
    const server = await serve(
      { fetch: async (request) => new Response(new URL(request.url).host), connect: refuse },
      0,
      "::1",
    );
    onTestFinished(() => server.close());
    expect(server.origin).toMatch(/^http:\/\/\[::1\]:\d+$/);
    expect(await (await fetch(server.origin)).text()).toBe(new URL(server.origin).host);
  });

  it("answers 500 when the handler throws", async () => {
    const { origin } = await startServer();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => error.mockRestore());
    expect(await oneAtATime().post(`${origin}/throw`, new Uint8Array(3))).toMatchObject({ status: 500 });
    expect(error).toHaveBeenCalledWith(new Error("the handler throws"));
  });

  it("gives a socket to what its handler answers an upgrade with, which is sent each message whole and told when the other end closes", async () => {
    const onClose = vi.fn();
    const { origin } = await startServer(async (request) => (socket) => {
      socket.send(new TextEncoder().encode(new URL(request.url).pathname));
      return new Promise((resolve) =>
        socket.receive(
          (message) => socket.send(Uint8Array.from(message).reverse()),
          () => resolve(onClose()),
        ),
      );
    });
    const socket = openSocket(origin, "/pickup");
    expect(new Uint8Array((await eventOf<MessageEvent>(socket, "message")).data)).toEqual(
      new TextEncoder().encode("/pickup"),
    );
    const message = new Uint8Array(256 * 1024).map((_, at) => at % 251);
    socket.send(message);
    expect(new Uint8Array((await eventOf<MessageEvent>(socket, "message")).data)).toEqual(message.reverse());
    socket.close();
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("closes a socket with the code and the reason that what took it gives", async () => {
    const { origin } = await startServer(async () => async (socket) => socket.close(4403, "the request is refused"));
    expect(await eventOf<CloseEvent>(openSocket(origin), "close")).toMatchObject({
      code: 4403,
      reason: "the request is refused",
    });
  });

  it.each([
    ["answers with a refusal", refuse],
    [
      "throws",
      async () => {
        throw new Error("the handler throws");
      },
    ],
  ])("opens no socket for an upgrade that its handler %s", async (_, connect) => {
    const { origin } = await startServer(connect);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => error.mockRestore());
    const socket = openSocket(origin);
    const opened = vi.fn();
    socket.addEventListener("open", opened);
    await eventOf(socket, "close");
    expect(opened).not.toHaveBeenCalled();
    expect(error.mock.calls).toEqual(connect === refuse ? [] : [[new Error("the handler throws")]]);
  });

  it("closes the sockets it gave as going away when it closes", async () => {
    const server = await startServer(async () => async () => {});
    const socket = openSocket(server.origin);
    await eventOf(socket, "open");
    const closing = eventOf<CloseEvent>(socket, "close");
    await server.close();
    expect(await closing).toMatchObject({ code: 1001 });
  });

  it("closes once what took each socket is done with it, however long after the socket closed", async () => {
    let finish = () => {};
    const done = new Promise<void>((resolve) => (finish = resolve));
    const server = await startServer(async () => () => done);
    const socket = openSocket(server.origin);
    await eventOf(socket, "open");
    const closed = vi.fn();
    const closing = server.close().then(closed);
    await eventOf(socket, "close");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(closed).not.toHaveBeenCalled();
    finish();
    await closing;
  });

  it("closes a socket as failed, and closes all the same, once what took the socket fails, which it logs", async () => {
    const server = await startServer(async () => async () => {
      throw new Error("the socket is not taken");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => error.mockRestore());
    expect(await eventOf<CloseEvent>(openSocket(server.origin), "close")).toMatchObject({ code: 1011 });
    expect(error).toHaveBeenCalledWith(new Error("the socket is not taken"));
    await server.close();
  });

  it("closes while its handler looks at an upgrade, which opens no socket though the handler takes it then", async () => {
    let enter = () => {};
    const entered = new Promise<void>((resolve) => (enter = resolve));
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const take = vi.fn();
    const server = await startServer(async () => {
      enter();
      await answered;
      return take;
    });
    const socket = openSocket(server.origin);
    const opened = vi.fn();
    socket.addEventListener("open", opened);
    const closed = eventOf(socket, "close");
    await entered;
    const closing = server.close();
    answer();
    await closing;
    await closed;
    expect(opened).not.toHaveBeenCalled();
    expect(take).not.toHaveBeenCalled();
  });
});
