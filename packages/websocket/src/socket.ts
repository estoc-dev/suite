import { type Channel, channelOver } from "@estoc/channel";

/** why: a structural type, so that a `WebSocket` of a browser and one of `ws` both fit. */
interface Socket {
  binaryType: string;
  readonly readyState: number;
  readonly CONNECTING: number;
  readonly CLOSED: number;
  send(data: Uint8Array<ArrayBuffer> | string): void;
  close(): void;
  addEventListener(type: "open" | "error", listener: () => void): void;
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
  addEventListener(type: "close", listener: () => void): void;
}

const SIGN_INTERVAL_MILLISECONDS = 10_000;
const SIGN_REQUEST = "ping";
const SIGN = "pong";

/**
 * - must: the other end of the socket is given to this too, as it is asked for a sign that another end does
 *   not give, and the channel closes for want of one.
 * - why: a connection that was cut tells neither end, so each end asks the other for a sign at an interval,
 *   and takes it as closed where nothing arrived by the time it asks next. A sign is text, which no message
 *   of a channel is.
 */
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
  let signRequests: ReturnType<typeof setInterval> | undefined;
  return channelOver({
    send(message) {
      if (waitingMessages === undefined) socket.send(message);
      else waitingMessages.push(message);
    },
    close() {
      clearInterval(signRequests);
      socket.close();
    },
    listen(onMessage, onClose) {
      let isAwaitingSign = false;
      const end = () => {
        clearInterval(signRequests);
        onClose();
      };
      // why: the receiver is told here and not by the socket, which waits for the other end to close with it.
      const closeAndEnd = () => {
        socket.close();
        end();
      };
      const requestSign = () => {
        if (isAwaitingSign) return closeAndEnd();
        isAwaitingSign = true;
        socket.send(SIGN_REQUEST);
      };
      const requestSigns = () => {
        signRequests = setInterval(requestSign, SIGN_INTERVAL_MILLISECONDS);
      };
      socket.addEventListener("message", ({ data }) => {
        isAwaitingSign = false;
        // why: `instanceof ArrayBuffer` is false of what a socket of another window brings, so text is told by its type.
        if (typeof data !== "string") return onMessage(new Uint8Array(data as ArrayBuffer));
        if (data === SIGN) return;
        if (data === SIGN_REQUEST) return socket.send(SIGN);
        // why: other text is no message of a channel, and one passed over would leave whoever waits for
        // what the other end meant by it waiting, so the channel closes.
        closeAndEnd();
      });
      socket.addEventListener("close", end);
      if (socket.readyState === socket.CLOSED) end();
      else if (socket.readyState === socket.CONNECTING) socket.addEventListener("open", requestSigns);
      else requestSigns();
    },
  });
}
