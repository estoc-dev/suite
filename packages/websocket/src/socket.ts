import { type Channel, channelOver } from "@estoc/channel";

/** why: a structural type, so that a `WebSocket` of a browser and one of `ws` both fit. */
interface Socket {
  binaryType: string;
  readonly readyState: number;
  readonly CONNECTING: number;
  readonly CLOSED: number;
  send(data: Uint8Array<ArrayBuffer>): void;
  close(): void;
  addEventListener(type: "open" | "error", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
  addEventListener(type: "close", listener: () => void): void;
}

export function socketChannel(socket: Socket): Channel {
  socket.binaryType = "arraybuffer";
  // why: a socket of `ws` throws an error that no one listens for; it closes next, which the receiver is told.
  socket.addEventListener("error", () => {});
  // why: an earlier `open` listener can send while this channel still has waiting messages, so `send`
  // checks for waiting messages and not for `readyState`.
  let waitingMessages: Uint8Array<ArrayBuffer>[] | undefined = socket.readyState === socket.CONNECTING ? [] : undefined;
  socket.addEventListener("open", () => {
    for (const message of waitingMessages ?? []) socket.send(message);
    waitingMessages = undefined;
  });
  return channelOver({
    send(message) {
      if (waitingMessages === undefined) socket.send(message);
      else waitingMessages.push(message);
    },
    close: () => socket.close(),
    listen(onMessage, onClose) {
      socket.addEventListener("message", ({ data }) => {
        // why: `instanceof ArrayBuffer` is false of what a socket of another window brings, so text is told by its type.
        if (typeof data !== "string") return onMessage(new Uint8Array(data as ArrayBuffer));
        // why: text is no message of a channel, and one passed over would leave whoever waits for what
        // the other end meant by it waiting, so the channel closes.
        socket.close();
        onClose();
      });
      socket.addEventListener("close", onClose);
      if (socket.readyState === socket.CLOSED) onClose();
    },
  });
}
