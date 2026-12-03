import { type IncomingMessage, type Server, STATUS_CODES } from "node:http";
import type { Channel } from "@estoc/channel";
import { WebSocketServer } from "ws";
import { socketChannel } from "./socket.ts";

export interface ServedChannels {
  close(): Promise<void>;
}

/**
 * must: what `serviceOf` gives for a request is the status that the request is refused with, or what
 * serves the channel that the request opens, whose promise ends once it is done with the channel.
 */
export function serveChannels(
  server: Server,
  serviceOf: (request: IncomingMessage) => number | ((channel: Channel) => Promise<void>),
): ServedChannels {
  const sockets = new WebSocketServer({ noServer: true });
  const unfinishedServices = new Map<Channel, Promise<void>>();
  server.on("upgrade", (request, duplex, head) => {
    const service = serviceOf(request);
    if (typeof service === "number") {
      duplex.end(`HTTP/1.1 ${service} ${STATUS_CODES[service]}\r\nconnection: close\r\n\r\n`);
      return;
    }
    sockets.handleUpgrade(request, duplex, head, (webSocket) => {
      const channel = socketChannel(webSocket);
      unfinishedServices.set(
        channel,
        service(channel).finally(() => unfinishedServices.delete(channel)),
      );
    });
  });
  return {
    async close() {
      // why: closing `sockets` closes none of its clients; from then on it refuses each request.
      sockets.close();
      for (const channel of unfinishedServices.keys()) channel.close();
      await Promise.all(unfinishedServices.values());
    },
  };
}
