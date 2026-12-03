import { createServer, type IncomingMessage, STATUS_CODES } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type WebSocket, WebSocketServer } from "ws";
import type { Socket } from "./socket.ts";

export interface HttpServer {
  readonly origin: string;
  close(): Promise<void>;
}

export interface Handler {
  fetch(request: Request): Promise<Response>;
  /** must: what it gives to take a socket ends once it is done with the socket, which `close` waits for. */
  connect(request: Request): Promise<Response | ((socket: Socket) => Promise<void>)>;
}

const GOING_AWAY_CODE = 1001;
const FAILURE_CODE = 1011;

/**
 * why: a request's body comes in as the handler reads it rather than whole, so a handler that stops
 * reading at a limit holds none of the rest of a large body.
 */
export async function serve(handler: Handler, port: number, host = "127.0.0.1"): Promise<HttpServer> {
  const server = createServer(async (incoming, outgoing) => {
    let response: Response;
    try {
      response = await handler.fetch(requestOf(incoming, origin));
    } catch (error) {
      console.error(error);
      response = new Response(null, { status: 500 });
    }
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body === null) outgoing.end();
    // why: a client that went away takes no answer.
    else await pipeline(Readable.from(response.body), outgoing).catch(() => {});
  });
  const sockets = new WebSocketServer({ noServer: true });
  const unfinishedSockets = new Set<Promise<void>>();
  server.on("upgrade", async (incoming, duplex, head) => {
    let taken: Response | ((socket: Socket) => Promise<void>);
    try {
      taken = await handler.connect(requestOf(incoming, origin));
    } catch (error) {
      console.error(error);
      taken = new Response(null, { status: 500 });
    }
    if (taken instanceof Response) {
      duplex.end(`HTTP/1.1 ${taken.status} ${STATUS_CODES[taken.status]}\r\nconnection: close\r\n\r\n`);
      return;
    }
    const take = taken;
    sockets.handleUpgrade(incoming, duplex, head, (webSocket) => {
      const unfinishedSocket = take(socketOf(webSocket))
        .catch((error) => {
          console.error(error);
          webSocket.close(FAILURE_CODE);
        })
        .finally(() => unfinishedSockets.delete(unfinishedSocket));
      unfinishedSockets.add(unfinishedSocket);
    });
  });
  await new Promise<void>((resolve) => server.listen(port, host, resolve));
  const address = server.address() as AddressInfo;
  const origin = `http://${address.family === "IPv6" ? `[${address.address}]` : address.address}:${address.port}`;
  return {
    origin,
    async close() {
      // why: closing `sockets` closes none of its clients; it turns away each upgrade that a handler
      // answers from then on, which would open a socket once the ones open now were told.
      sockets.close();
      for (const webSocket of sockets.clients) webSocket.close(GOING_AWAY_CODE);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await Promise.all(unfinishedSockets);
    },
  };
}

function socketOf(webSocket: WebSocket): Socket {
  webSocket.binaryType = "arraybuffer";
  // why: a socket throws an error that no one listens for; it closes next, which the receiver is told.
  webSocket.on("error", () => {});
  return {
    send: (message) => webSocket.send(message),
    receive(onMessage, onClose) {
      webSocket.on("message", (data) => onMessage(new Uint8Array(data as ArrayBuffer)));
      webSocket.on("close", onClose);
    },
    close: (code, reason) => webSocket.close(code, reason),
  };
}

function requestOf(incoming: IncomingMessage, origin: string): Request {
  const method = incoming.method ?? "GET";
  const body = method === "GET" || method === "HEAD" ? null : bodyOf(incoming);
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
