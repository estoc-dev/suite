/**
 * - must: an implementation delivers each message whole at the other end, in the order sent.
 * - must: an implementation drops what it is given to send once it is closed.
 */
export interface Channel {
  send(message: Uint8Array<ArrayBuffer>): void;
  /**
   * - must: call this once; a channel has one receiver.
   * - must: an implementation keeps for the receiver what arrives before this is called, and once this
   *   end closes, drops what the receiver has not yet been given.
   * - must: an implementation calls `onClose` once, after either end closes, and `onMessage` not after it.
   */
  receive(onMessage: (message: Uint8Array) => void, onClose: () => void): void;
  close(): void;
}

/**
 * - must: `send` gives the other end each message whole, in the order sent, and drops what it is given
 *   once the other end closed.
 * - must: from when `listen` is called, it gives `onMessage` each message that arrives, in order, and
 *   calls `onClose` when the other end closes.
 */
export interface Carrier {
  send(message: Uint8Array<ArrayBuffer>): void;
  close(): void;
  listen(onMessage: (message: Uint8Array) => void, onClose: () => void): void;
}

/**
 * why: a socket keeps a message for no listener that comes later, and a port keeps one only until it is
 * started, so the carrier is listened to from here on and what arrives is kept for the receiver.
 */
export function channelOver(carrier: Carrier): Channel {
  const waitingMessages: Uint8Array[] = [];
  let receiver: { onMessage(message: Uint8Array): void; onClose(): void } | undefined;
  let isClosed = false;
  const tellOfClose = () => {
    if (isClosed) return;
    isClosed = true;
    receiver?.onClose();
  };
  carrier.listen((message) => {
    if (isClosed) return;
    if (receiver === undefined) waitingMessages.push(message);
    else receiver.onMessage(message);
  }, tellOfClose);
  return {
    send(message) {
      if (!isClosed) carrier.send(message);
    },
    receive(onMessage, onClose) {
      // why: the receiver is noted only once it has what waited for it, so that one that closes this end
      // while it is given them is told of the close after them, once.
      for (let message = waitingMessages.shift(); message !== undefined; message = waitingMessages.shift())
        onMessage(message);
      receiver = { onMessage, onClose };
      if (isClosed) onClose();
    },
    close() {
      carrier.close();
      waitingMessages.length = 0;
      tellOfClose();
    },
  };
}

/**
 * why: a signal outlives the channels that are opened under it one after another, so a channel that
 * closed listens to it no more.
 */
export function channelClosingOnAbort(channel: Channel, signal: AbortSignal): Channel {
  const close = () => channel.close();
  signal.addEventListener("abort", close, { once: true });
  if (signal.aborted) close();
  return {
    send: (message) => channel.send(message),
    receive(onMessage, onClose) {
      channel.receive(onMessage, () => {
        signal.removeEventListener("abort", close);
        onClose();
      });
    },
    close,
  };
}

type Port = Pick<MessagePort, "postMessage" | "close" | "start" | "addEventListener">;

function portCarrier(port: Port): Carrier {
  return {
    send: (message) => port.postMessage(message),
    close() {
      port.postMessage(null);
      port.close();
    },
    listen(onMessage, onClose) {
      port.addEventListener("message", ({ data }) => {
        // biome-ignore lint/nursery/noUnsafeTypeAssertion: the other end of the port sends bytes, or null as it closes.
        if (data !== null) return onMessage(data as Uint8Array);
        port.close();
        onClose();
      });
      port.start();
    },
  };
}

/**
 * - why: a browser gives a port no event when either end closes, so the end that closes sends `null`
 *   first, which is not a message.
 * - must: an end that is ended without closing, as by terminating its worker, sends nothing, so
 *   whoever ends it also calls `close()` on the channel over the other end, which tells its receiver;
 *   closing that port tells no one.
 */
export function portChannel(port: Port): Channel {
  return channelOver(portCarrier(port));
}

/**
 * - must: its promise ends only once it is done with the channel and with what it began for it.
 * - must: its promise does not reject.
 */
export type ChannelService = (channel: Channel) => Promise<void>;

interface NamedPort {
  readonly name: string;
  readonly port: MessagePort;
}

/**
 * why: a worker or a frame that ended sent no `null` on its ports, which is how an end tells the other of
 * its close, so the channel is told at `end` that the other end closed: what had arrived from it still
 * waits for the receiver.
 */
function portChannelClosingAt(port: MessagePort, end: Promise<void>): Channel {
  const { send, close, listen } = portCarrier(port);
  return channelOver({
    send,
    close,
    listen: (onMessage, onClose) => {
      listen(onMessage, onClose);
      void end.then(() => {
        port.close();
        onClose();
      });
    },
  });
}

type NamedServices = Iterable<readonly [name: string, service: ChannelService]>;

function serveNamedPorts(
  source: Pick<EventTarget, "addEventListener">,
  servicesByName: ReadonlyMap<string, ChannelService>,
): void {
  source.addEventListener("message", (event) => {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the source is one that a `ServingWorker` or a `ServingFrame` sends named ports to.
    const { name, port } = (event as MessageEvent<NamedPort>).data;
    const channel = portChannel(port);
    // why: a channel whose service ended, or whose name has none, is left with no receiver at this end,
    // and closing it tells the page so.
    void Promise.resolve(servicesByName.get(name)?.(channel)).finally(() => channel.close());
  });
}

/**
 * - must: make this in the step that makes the worker, as a worker that did not load gives its error once.
 * - must: the worker serves its channels with `serveWorkerChannels`.
 * - must: whoever ends the worker does it with `terminate` here.
 */
export class ServingWorker {
  readonly #worker: Pick<Worker, "postMessage" | "addEventListener" | "terminate">;
  readonly #end = Promise.withResolvers<void>();

  constructor(worker: Pick<Worker, "postMessage" | "addEventListener" | "terminate">) {
    this.#worker = worker;
    // why: a worker gives an error where it did not load and where it threw what nothing in it caught, and
    // one that threw runs on. Each is taken to have failed and is terminated, so that no service in it
    // waits on a channel that the page was told is closed.
    worker.addEventListener("error", () => this.terminate());
  }

  channelNamed(name: string): Channel {
    const { port1, port2 } = new MessageChannel();
    this.#worker.postMessage({ name, port: port2 } satisfies NamedPort, [port2]);
    return portChannelClosingAt(port1, this.#end.promise);
  }

  terminate(): void {
    this.#worker.terminate();
    this.#end.resolve();
  }
}

/**
 * - must: call this as the worker starts and before it awaits anything, so the listener is in place for
 *   a channel that a page opens as soon as the worker is made.
 * - must: the worker is sent nothing but by a `ServingWorker`.
 */
export function serveWorkerChannels(scope: Pick<EventTarget, "addEventListener">, services: NamedServices): void {
  serveNamedPorts(scope, new Map(services));
}

/**
 * - must: the document that `attributes` have the frame load first serves its channels with
 *   `serveFrameChannels`.
 * - must: the page trusts that document with what it sends on these channels, as nothing here tells which
 *   document took them.
 * - must: the frame leaves its document by `remove` here, and not along with `parent`.
 */
export class ServingFrame {
  readonly #frame: HTMLIFrameElement;
  readonly #documentPort: MessagePort;
  readonly #end = Promise.withResolvers<void>();
  readonly hasLoadedAnotherDocument: Promise<void>;

  constructor(parent: Element, attributes: Readonly<Record<string, string>>) {
    const frame = parent.ownerDocument.createElement("iframe");
    for (const [name, value] of Object.entries(attributes)) frame.setAttribute(name, value);
    const { port1, port2 } = new MessageChannel();
    const nextLoad = Promise.withResolvers<void>();
    frame.addEventListener(
      "load",
      () => {
        // why: the listener of the document may not be in place before the load. Only "*" addresses an
        // opaque origin, which a sandboxed document has.
        frame.contentWindow?.postMessage(port2, "*", [port2]);
        frame.addEventListener(
          "load",
          () => {
            this.#endChannels();
            nextLoad.resolve();
          },
          { once: true },
        );
      },
      { once: true },
    );
    parent.append(frame);
    this.#frame = frame;
    this.#documentPort = port1;
    this.hasLoadedAnotherDocument = nextLoad.promise;
  }

  channelNamed(name: string): Channel {
    const { port1, port2 } = new MessageChannel();
    // why: the named port goes by the port that one document took, and not to the frame, which by now may
    // hold another document.
    this.#documentPort.postMessage({ name, port: port2 } satisfies NamedPort, [port2]);
    return portChannelClosingAt(port1, this.#end.promise);
  }

  remove(): void {
    this.#endChannels();
    this.#frame.remove();
  }

  #endChannels(): void {
    this.#documentPort.close();
    this.#end.resolve();
  }
}

/**
 * - must: call this as the script of the document starts and before it awaits anything, so the listener is
 *   in place by the load of the frame.
 * - must: the page that holds the frame sends it nothing but by a `ServingFrame`.
 */
export function serveFrameChannels(
  scope: Pick<Window, "addEventListener"> & { readonly parent: object },
  services: NamedServices,
): void {
  const servicesByName = new Map(services);
  scope.addEventListener("message", ({ source, data }) => {
    // why: any window that holds this one can send to it, and only the page that holds the frame opens channels.
    if (source !== scope.parent) return;
    const documentPort: MessagePort = data;
    serveNamedPorts(documentPort, servicesByName);
    documentPort.start();
  });
}
