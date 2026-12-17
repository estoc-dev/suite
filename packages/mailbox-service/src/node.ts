import { createServer, type IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { serveChannels } from "@estoc/websocket/node";
import type { MailboxService } from "./server.ts";

export interface HttpServer {
  readonly origin: string;
  close(): Promise<void>;
}

/**
 * why: a request's body comes in as the handler reads it rather than whole, so a handler that stops
 * reading at a limit holds none of the rest of a large body.
 */
export async function serve(
  service: Pick<MailboxService, "fetch" | "channelServiceAt">,
  port: number,
  host = "127.0.0.1",
): Promise<HttpServer> {
  const server = createServer(async (incoming, outgoing) => {
    let response: Response;
    try {
      response = await service.fetch(requestOf(incoming, origin));
    } catch (error) {
      console.error(error);
      response = new Response(null, { status: 500 });
    }
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body === null) outgoing.end();
    // why: a client that went away takes no answer.
    else await pipeline(Readable.from(response.body), outgoing).catch(() => {});
  });
  const channels = serveChannels(server, async ({ url = "/" }) => {
    try {
      return (await service.channelServiceAt(new URL(url, origin).pathname)) ?? 404;
    } catch (error) {
      console.error(error);
      return 500;
    }
  });
  await new Promise<void>((resolve) => server.listen(port, host, resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the server listens on no TCP port");
  const origin = `http://${address.family === "IPv6" ? `[${address.address}]` : address.address}:${address.port}`;
  return {
    origin,
    async close() {
      const serverClose = new Promise<void>((resolve) => server.close(() => resolve()));
      await channels.close();
      await serverClose;
    },
  };
}

function requestOf(incoming: IncomingMessage, origin: string): Request {
  const method = incoming.method ?? "GET";
  const body = method === "GET" || method === "HEAD" ? null : bodyOf(incoming);
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: Node takes `duplex` to send a stream as the body, and `RequestInit` has no type for it.
  return new Request(new URL(incoming.url ?? "/", origin), { method, body, duplex: "half" } as RequestInit);
}

/**
 * - why: nothing is read until the stream is, so that Node reads and drops a body that no one reads.
 * - why: once the stream is canceled, the rest of the body is read and dropped too, rather than
 *   through `Readable.toWeb`, which closes the connection then, and a client can find it closed
 *   under its next request.
 */
function bodyOf(incoming: IncomingMessage): ReadableStream<Uint8Array> {
  const chunks = incoming.iterator({ destroyOnReturn: false });
  return new ReadableStream(
    {
      async pull(controller) {
        const { done, value } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      async cancel() {
        await chunks.return?.();
        incoming.resume();
      },
    },
    { highWaterMark: 0 },
  );
}
