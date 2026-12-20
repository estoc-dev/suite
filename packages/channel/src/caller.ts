import { type DataOf, type Reader, readObject, type SchemaObject } from "@estoc/object";
import { type CallKind, callSchema, replySchema } from "./call.ts";
import type { Channel } from "./channel.ts";
import { type Attach, attachObject, decodeMessage, type Message, MessageWriter } from "./message.ts";

interface WaitingCall {
  resolve(reply: Message<typeof replySchema>): void;
  reject(error: Error): void;
}

export class Caller {
  readonly #channel: Channel;
  #waitingCalls: Map<number, WaitingCall> | undefined = new Map();
  #lastId = 0;
  readonly isToldOfClose: Promise<void>;

  constructor(channel: Channel) {
    this.#channel = channel;
    const close = Promise.withResolvers<void>();
    this.isToldOfClose = close.promise;
    channel.receive(
      (message) => {
        let reply: Message<typeof replySchema>;
        try {
          reply = decodeMessage(message, replySchema);
        } catch {
          // why: there is no telling which call a message that is not a reply would answer, so the
          // channel is closed, which fails every call that waits.
          channel.close();
          return;
        }
        const { id } = reply.data;
        this.#waitingCalls?.get(id)?.resolve(reply);
        this.#waitingCalls?.delete(id);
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
    parametersOf: (attach: Attach) => NoInfer<DataOf<P>>,
  ): Promise<{ readonly result: DataOf<R>; readonly attachments: Reader }> {
    this.#lastId += 1;
    const id = this.#lastId;
    const writer = new MessageWriter();
    const parameters = attachObject(writer.attach, kind.parameters, parametersOf(writer.attach));
    const call = writer.encode(callSchema, { id, parameters });
    // why: this is asked once the parameters are written and not before, as `parametersOf` can close the channel.
    const waitingCalls = this.#waitingCalls;
    if (waitingCalls === undefined) throw new Error("the channel is closed");
    const { data, attachments } = await new Promise<Message<typeof replySchema>>((resolve, reject) => {
      waitingCalls.set(id, { resolve, reject });
      this.#channel.send(call);
    });
    if (data.error !== undefined) throw new Error(data.error);
    if (data.result === undefined) throw new Error("the reply holds neither a result nor an error");
    return { result: (await readObject(attachments, data.result.link, kind.result)).data, attachments };
  }
}
