import { DataObject, type DataWithTargetsOf, encodeObject, type SchemaObject } from "@estoc/object";
import { type CallKind, callSchema, replySchema } from "./call.ts";
import type { Channel } from "./channel.ts";
import { encodeMessage, noSharedBlobs, ReceivedMessage, type SharedBlobs } from "./message.ts";

const closeBeforeReply = () => new Error("the channel closed before the reply");

interface WaitingCall {
  resolve(reply: DataObject<typeof replySchema>): void;
  reject(error: Error): void;
}

export class Caller {
  readonly #channel: Channel;
  readonly #sharedBlobs: SharedBlobs;
  #waitingCalls: Map<number, WaitingCall> | undefined = new Map();
  #lastId = 0;
  readonly isToldOfClose: Promise<void>;

  constructor(channel: Channel, sharedBlobs: SharedBlobs = noSharedBlobs) {
    this.#channel = channel;
    this.#sharedBlobs = sharedBlobs;
    const close = Promise.withResolvers<void>();
    this.isToldOfClose = close.promise;
    channel.receive(
      (message) => {
        let reply: ReceivedMessage<typeof replySchema>;
        try {
          reply = new ReceivedMessage(message, replySchema, sharedBlobs);
        } catch {
          // why: a call is told by the id of a message that fits the Reply schema whole, so what does not fit names
          // no call to fail alone.
          channel.close();
          return;
        }
        // why: the call is taken as the reply arrives and not once the blobs of the reply are read, so that a
        // reply is of a call that was sent before it came.
        const { id } = reply.data;
        const waitingCall = this.#waitingCalls?.get(id);
        this.#waitingCalls?.delete(id);
        if (waitingCall !== undefined) reply.readObject().then(waitingCall.resolve, waitingCall.reject);
      },
      () => {
        const waitingCalls = this.#waitingCalls;
        this.#waitingCalls = undefined;
        for (const { reject } of waitingCalls?.values() ?? []) reject(closeBeforeReply());
        close.resolve();
      },
    );
  }

  async call<P extends SchemaObject, R extends SchemaObject>(
    kind: CallKind<P, R>,
    parameters: NoInfer<DataWithTargetsOf<P>>,
  ): Promise<DataObject<R>> {
    if (this.#waitingCalls === undefined) throw new Error("the channel is closed");
    this.#lastId += 1;
    const id = this.#lastId;
    const call = encodeObject(callSchema, {
      id,
      parameters: encodeObject(kind.parameters, parameters),
    });
    // why: a call waits for a reply only once its message is sent, so no reply is taken for one that is not, and
    // until then the close of the channel fails it here.
    const message = await Promise.race([
      encodeMessage(call, this.#sharedBlobs),
      this.isToldOfClose.then(() => {
        throw closeBeforeReply();
      }),
    ]);
    const reply = await new Promise<DataObject<typeof replySchema>>((resolve, reject) => {
      if (this.#waitingCalls === undefined) throw closeBeforeReply();
      this.#waitingCalls.set(id, { resolve, reject });
      this.#channel.send(message);
    });
    const { result, error } = reply.data;
    if (error !== undefined) throw new Error(error);
    if (result === undefined) throw new Error("the reply holds neither a result nor an error");
    return new DataObject(await reply.readLinkedObject(result.link), kind.result);
  }
}
