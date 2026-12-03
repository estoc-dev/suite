import { type IncomingMessage, type Server, STATUS_CODES } from "node:http";
import type { Channel } from "@estoc/channel";
import { WebSocketServer } from "ws";
import { socketChannel } from "./socket.ts";

/**
 * - must: its promise ends only once it is done with the channel and with what it began for it.
 * - must: its promise does not reject.
 */
export type ChannelService = (channel: Channel) => Promise<void>;

export type RefusalStatus = number;

export interface ServedChannels {
  close(): Promise<void>;
}

/** must: `serviceOf` neither throws nor gives a promise that rejects. */
export function serveChannels(
  server: Server,
  serviceOf: (request: IncomingMessage) => ChannelService | RefusalStatus | Promise<ChannelService | RefusalStatus>,
): ServedChannels {
  const sockets = new WebSocketServer({ noServer: true });
  const unfinishedServices = new Map<Channel, Promise<void>>();
  let isClosed = false;
  server.on("upgrade", async (request, duplex, head) => {
    // why: Node listens for no error of the connection of a request it hands over, so one that resets
    // while `serviceOf` is waited for would throw where nothing catches it.
    duplex.on("error", () => {});
    const service = isClosed ? 503 : await serviceOf(request);
    if (typeof service === "number") {
      duplex.end(`HTTP/1.1 ${service} ${STATUS_CODES[service]}\r\nconnection: close\r\n\r\n`);
      return;
    }
    sockets.handleUpgrade(request, duplex, head, (webSocket) => {
      const channel = socketChannel(webSocket);
      // why: the service runs after the channel is among the unfinished, so that one that has these
      // channels closed before it first waits is told of the close and waited for.
      const serving = Promise.resolve()
        .then(() => service(channel))
        .finally(() => {
          channel.close();
          unfinishedServices.delete(channel);
        });
      unfinishedServices.set(channel, serving);
    });
  });
  return {
    async close() {
      isClosed = true;
      // why: a request that was being asked about when this is called is past the refusal above, and
      // what would open its socket refuses it once closed.
      sockets.close();
      for (const channel of unfinishedServices.keys()) channel.close();
      await Promise.all(unfinishedServices.values());
    },
  };
}
