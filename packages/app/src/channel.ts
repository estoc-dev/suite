/**
 * - must: an implementation delivers each message whole at the other end, in the order sent.
 * - must: nothing that crosses is kept from either end, so connect both ends only inside the boundary
 *   of the user that the store is in.
 */
export interface Channel {
  send(message: Uint8Array<ArrayBuffer>): void;
  /**
   * - must: call this once; a channel has one receiver.
   * - must: an implementation calls `onClose` once, when either end closes.
   */
  receive(onMessage: (message: Uint8Array) => void, onClose: () => void): void;
  close(): void;
}

/**
 * - why: a browser gives a port no event when either end closes, so the end that closes sends `null`
 *   first, which is not a message.
 * - must: an end that is ended without closing, as by terminating its worker, sends nothing, so
 *   whoever ends it closes the other end too.
 */
export function portChannel(port: MessagePort): Channel {
  let isClosed = false;
  let notifyReceiver = () => {};
  function finish() {
    if (isClosed) return;
    isClosed = true;
    port.close();
    notifyReceiver();
  }
  return {
    send: (message) => port.postMessage(message),
    receive(onMessage, onClose) {
      if (isClosed) return onClose();
      notifyReceiver = onClose;
      port.addEventListener("message", ({ data }) => (data === null ? finish() : onMessage(data as Uint8Array)));
      port.start();
    },
    close() {
      if (!isClosed) port.postMessage(null);
      finish();
    },
  };
}

/**
 * - must: the worker serves each port that it is sent, as one that calls `serveInWorker` does.
 * - must: whoever terminates the worker closes the channel too.
 */
export function workerChannel(worker: Pick<Worker, "postMessage" | "addEventListener">): Channel {
  const { port1, port2 } = new MessageChannel();
  worker.postMessage(port2, [port2]);
  const channel = portChannel(port1);
  // why: a worker that did not load, or that threw what nothing in it caught, closes no port.
  worker.addEventListener("error", () => channel.close());
  return channel;
}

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
  return {
    send(message) {
      if (waitingMessages === undefined) socket.send(message);
      else waitingMessages.push(message);
    },
    receive(onMessage, onClose) {
      if (socket.readyState === socket.CLOSED) return onClose();
      socket.addEventListener("message", ({ data }) => onMessage(new Uint8Array(data as ArrayBuffer)));
      socket.addEventListener("close", onClose);
    },
    close: () => socket.close(),
  };
}
