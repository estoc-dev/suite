/**
 * - must: an implementation delivers each message whole at the other end, in the order sent.
 * - must: an implementation drops what it is given to send once it is closed.
 */
export interface Channel {
  send(message: Uint8Array<ArrayBuffer>): void;
  /**
   * - must: call this once; a channel has one receiver.
   * - must: an implementation keeps for the receiver what arrives before this is called, and drops it
   *   when this end closes first.
   * - must: an implementation calls `onClose` once, after either end closes, and `onMessage` not after it.
   */
  receive(onMessage: (message: Uint8Array) => void, onClose: () => void): void;
  close(): void;
}

/**
 * why: a socket keeps a message for no listener that comes later, and a port keeps one only until it is
 * started, so a carrier listens from when it is made and this keeps what arrives for the receiver.
 */
class ReceivingEnd {
  readonly #waitingMessages: Uint8Array[] = [];
  #receiver: { onMessage(message: Uint8Array): void; onClose(): void } | undefined;
  #isClosed = false;

  deliver(message: Uint8Array): void {
    if (this.#isClosed) return;
    if (this.#receiver === undefined) this.#waitingMessages.push(message);
    else this.#receiver.onMessage(message);
  }

  deliverClose(): void {
    if (this.#isClosed) return;
    this.#isClosed = true;
    this.#receiver?.onClose();
  }

  close(): void {
    this.#waitingMessages.length = 0;
    this.deliverClose();
  }

  receive(onMessage: (message: Uint8Array) => void, onClose: () => void): void {
    // why: the receiver is noted only once it has what waited for it, so that one that closes this end
    // while it is given them is told of the close after them, once.
    for (let message = this.#waitingMessages.shift(); message !== undefined; message = this.#waitingMessages.shift())
      onMessage(message);
    this.#receiver = { onMessage, onClose };
    if (this.#isClosed) onClose();
  }
}

/**
 * - why: a browser gives a port no event when either end closes, so the end that closes sends `null`
 *   first, which is not a message.
 * - must: an end that is ended without closing, as by terminating its worker, sends nothing, so
 *   whoever ends it closes the other end too.
 */
export function portChannel(port: MessagePort): Channel {
  const receivingEnd = new ReceivingEnd();
  port.addEventListener("message", ({ data }) => {
    if (data !== null) return receivingEnd.deliver(data as Uint8Array);
    port.close();
    receivingEnd.deliverClose();
  });
  port.start();
  return {
    send: (message) => port.postMessage(message),
    receive: (onMessage, onClose) => receivingEnd.receive(onMessage, onClose),
    close() {
      port.postMessage(null);
      port.close();
      receivingEnd.close();
    },
  };
}

/**
 * - must: the worker receives on each port that it is sent, as the other end, through `portChannel`.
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
  const receivingEnd = new ReceivingEnd();
  socket.addEventListener("message", ({ data }) => receivingEnd.deliver(new Uint8Array(data as ArrayBuffer)));
  socket.addEventListener("close", () => receivingEnd.deliverClose());
  if (socket.readyState === socket.CLOSED) receivingEnd.deliverClose();
  return {
    send(message) {
      if (waitingMessages === undefined) socket.send(message);
      else waitingMessages.push(message);
    },
    receive: (onMessage, onClose) => receivingEnd.receive(onMessage, onClose),
    close() {
      socket.close();
      receivingEnd.close();
    },
  };
}
