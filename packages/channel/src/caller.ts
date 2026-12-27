import { DataObject, type DataOf, encodeObject, Reference, readObject, type SchemaObject } from "@estoc/object";
import { type CallKind, callSchema, replySchema } from "./call.ts";
import type { Channel } from "./channel.ts";
import { decodeMessage, encodeMessage, noSharedBlobs, type SharedBlobs } from "./message.ts";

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
        decodeMessage(message, replySchema, sharedBlobs).then(
          (reply) => {
            const { id } = reply.data;
            this.#waitingCalls?.get(id)?.resolve(reply);
            this.#waitingCalls?.delete(id);
          },
          // why: the id of a reply is read only over a scope that gives its closure, so a message that is not
          // read as a reply, as one that leaves out a blob of its closure is not, names no call here to fail
          // alone. The channel is closed, which fails every call that waits.
          () => channel.close(),
        );
      },
      () => {
        const waitingCalls = this.#waitingCalls;
        this.#waitingCalls = undefined;
        for (const { reject } of waitingCalls?.values() ?? []) reject(new Error("the channel closed before the reply"));
        close.resolve();
      },
    );
  }

  async call<P extends SchemaObject, R extends SchemaObject>(
    kind: CallKind<P, R>,
    parameters: NoInfer<DataOf<P>>,
  ): Promise<DataObject<R>> {
    const waitingCalls = this.#waitingCalls;
    if (waitingCalls === undefined) throw new Error("the channel is closed");
    this.#lastId += 1;
    const id = this.#lastId;
    const call = encodeObject(callSchema, {
      id,
      parameters: Reference.fromBlob(encodeObject(kind.parameters, parameters)),
    });
    const message = encodeMessage(call, this.#sharedBlobs);
    // why: the call waits from here on and not once its message is written, so that one whose channel closes
    // while the blobs it attaches are read fails as one that was sent does.
    const reply = await new Promise<DataObject<typeof replySchema>>((resolve, reject) => {
      waitingCalls.set(id, { resolve, reject });
      message.then(
        (bytes) => this.#channel.send(bytes),
        (error) => {
          waitingCalls.delete(id);
          reject(error);
        },
      );
    });
    const { result, error } = reply.data;
    if (error !== undefined) throw new Error(error);
    if (result === undefined) throw new Error("the reply holds neither a result nor an error");
    return new DataObject(await readObject(result), kind.result);
  }
}
