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
// why: a sign and a request for one are text, which no message of a channel is.
const SIGN_REQUEST = "ping";
const SIGN = "pong";

function channelOfSocket(socket: Socket, isRequestingSigns: boolean): Channel {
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
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: the socket is set to bring bytes as an `ArrayBuffer`.
        if (typeof data !== "string") return onMessage(new Uint8Array(data as ArrayBuffer));
        if (data === SIGN) return;
        if (data === SIGN_REQUEST) return socket.send(SIGN);
        // why: other text is no message of a channel, and one passed over would leave whoever waits for
        // what the other end meant by it waiting, so the channel closes.
        closeAndEnd();
      });
      socket.addEventListener("close", end);
      if (socket.readyState === socket.CLOSED) return end();
      if (!isRequestingSigns) return;
      if (socket.readyState === socket.CONNECTING) socket.addEventListener("open", requestSigns);
      else requestSigns();
    },
  });
}

export function socketChannel(socket: Socket): Channel {
  return channelOfSocket(socket, false);
}

/**
 * - must: the other end answers the text `ping` with the text `pong`, as a channel of `socketChannel` does.
 * - must: a message of the other end arrives whole within the interval at which a sign is asked for, as one
 *   that is on its way is no sign, and holds back the sign that was sent after it.
 * - why: a connection that was cut tells neither end, so this end asks the other for a sign at an interval,
 *   and takes the connection as closed where nothing arrived by the time it asks next.
 */
export function socketChannelClosingWithoutSigns(socket: Socket): Channel {
  return channelOfSocket(socket, true);
}
