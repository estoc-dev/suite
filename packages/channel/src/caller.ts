import { type Reader, readObject, type ValueMap } from "@estoc/object";
import { type CallKind, callSchema, type Reply, replySchema } from "./call.ts";
import type { Channel } from "./channel.ts";
import { type Attach, decodeMessage, type Message, MessageWriter } from "./message.ts";

export class Caller {
  readonly #channel: Channel;
  readonly #waitingCalls = new Map<number, { resolve(reply: Message<Reply>): void; reject(error: Error): void }>();
  #lastId = 0;
  #isClosed = false;
  readonly isToldOfClose: Promise<void>;

  constructor(channel: Channel) {
    this.#channel = channel;
    const close = Promise.withResolvers<void>();
    this.isToldOfClose = close.promise;
    channel.receive(
      (message) => {
        let reply: Message<Reply>;
        try {
          reply = decodeMessage(message, replySchema);
        } catch {
          // why: there is no telling which call a message that is not a reply would answer, so the
          // channel is closed, which fails every call that waits.
          channel.close();
          return;
        }
        const { id } = reply.data;
        this.#waitingCalls.get(id)?.resolve(reply);
        this.#waitingCalls.delete(id);
      },
      () => {
        this.#isClosed = true;
        for (const { reject } of this.#waitingCalls.values()) reject(new Error("the channel closed before the reply"));
        this.#waitingCalls.clear();
        close.resolve();
      },
    );
  }

  async call<P extends ValueMap, R extends ValueMap>(
    kind: CallKind<P, R>,
    parametersOf: (attach: Attach) => NoInfer<P>,
  ): Promise<{ readonly result: R; readonly attachments: Reader }> {
    if (this.#isClosed) throw new Error("the channel is closed");
    this.#lastId += 1;
    const id = this.#lastId;
    const writer = new MessageWriter();
    const parameters = writer.attachObject(kind.parameters, parametersOf(writer.attach));
    const call = writer.encode(callSchema, { id, parameters });
    const { data, attachments } = await new Promise<Message<Reply>>((resolve, reject) => {
      this.#waitingCalls.set(id, { resolve, reject });
      this.#channel.send(call);
    });
    if (data.error !== undefined) throw new Error(data.error);
    if (data.result === undefined) throw new Error("the reply holds neither a result nor an error");
    return { result: (await readObject(attachments, data.result.link, kind.result)).data, attachments };
  }
}
