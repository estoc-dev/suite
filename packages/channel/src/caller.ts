import { decodeObject, encodeObject, isValueMap, type ValueMap } from "@estoc/object";
import { type CallKind, callSchema, type Reply, replySchema } from "./call.ts";
import type { Channel } from "./channel.ts";

export class Caller {
  readonly #channel: Channel;
  readonly #waitingCalls = new Map<number, { resolve(reply: Reply): void; reject(error: Error): void }>();
  #lastId = 0;
  #isClosed = false;
  readonly isToldOfClose: Promise<void>;

  constructor(channel: Channel) {
    this.#channel = channel;
    const close = Promise.withResolvers<void>();
    this.isToldOfClose = close.promise;
    channel.receive(
      (message) => {
        let reply: Reply;
        try {
          reply = decodeObject(message, replySchema).data;
        } catch {
          // why: there is no telling which call a message that is not a reply would answer, so the
          // channel is closed, which fails every call that waits.
          channel.close();
          return;
        }
        this.#waitingCalls.get(reply.id)?.resolve(reply);
        this.#waitingCalls.delete(reply.id);
      },
      () => {
        this.#isClosed = true;
        for (const { reject } of this.#waitingCalls.values()) reject(new Error("the channel closed before the reply"));
        this.#waitingCalls.clear();
        close.resolve();
      },
    );
  }

  async call<P extends ValueMap, R extends ValueMap>(kind: CallKind<P, R>, parameters: NoInfer<P>): Promise<R> {
    if (this.#isClosed) throw new Error("the channel is closed");
    this.#lastId += 1;
    const id = this.#lastId;
    const call = encodeObject(callSchema, { id, name: kind.name, parameters }).bytes;
    const { result, error } = await new Promise<Reply>((resolve, reject) => {
      this.#waitingCalls.set(id, { resolve, reject });
      this.#channel.send(call);
    });
    if (error !== undefined) throw new Error(error);
    if (result === undefined || !isValueMap(result)) throw new Error("the reply holds neither a result nor an error");
    return kind.result.validate(result);
  }
}
