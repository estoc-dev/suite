import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve, sep } from "node:path";
import type { Runtime } from "@estoc/app";
import { socketChannel } from "@estoc/channel";
import { WebSocketServer } from "ws";

const mediaTypes: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};

// why: the folder holds other pages too, such as `index.html`; those keep a store of their own in a worker.
const pageOfChannel = "socket.html";

export interface ExplorerServer {
  readonly origin: string;
  close(): Promise<void>;
}

/**
 * - must: another user of the same machine reaches the loopback address too, and is given the store
 *   and has actions performed on it like any page, so run this only where every user is trusted with it.
 * - why: a WebSocket is refused unless its `Origin` is this server's, as a browser lets a page of any
 *   site open one to this port and says in `Origin`, which the page cannot set, which site it is of.
 *   A page that reached this port under a name made to resolve here is of that name's origin.
 * - why: the files hold nothing of the store, so they go to whoever asks.
 */
export async function serve(runtime: Runtime, pages: string, port: number): Promise<ExplorerServer> {
  const folder = resolve(pages);
  const server = createServer(async (incoming, outgoing) => {
    try {
      const { pathname } = new URL(incoming.url ?? "/", origin);
      const path = resolve(folder, `.${decodeURIComponent(pathname)}`);
      const file = pathname.endsWith("/") ? join(path, pageOfChannel) : path;
      // why: the check is on the decoded path, as `..%2f` steps out of the folder once decoded.
      if (!file.startsWith(folder + sep)) throw new Error(`${file} is outside ${folder}`);
      const body = await readFile(file);
      outgoing.writeHead(200, { "content-type": mediaTypes[extname(file)] ?? "application/octet-stream" }).end(body);
    } catch {
      outgoing.writeHead(404).end();
    }
  });
  const sockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    if (request.headers.origin !== origin) {
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(request, socket, head, (webSocket) => runtime.serve(socketChannel(webSocket)));
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    close() {
      for (const webSocket of sockets.clients) webSocket.terminate();
      server.closeAllConnections();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
