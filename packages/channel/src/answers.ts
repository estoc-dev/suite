import {
  type Link,
  type LinkValue,
  type Reader,
  readBlob,
  readObject,
  type SchemaObject,
  UntypedObject,
  type ValueMap,
} from "@estoc/object";
import { type Call, type CallKind, callSchema, replySchema } from "./call.ts";
import type { Channel } from "./channel.ts";
import { type Attach, attachObject, decodeMessage, type Message, MessageWriter } from "./message.ts";

type AttachResult = (call: Message<Call>, reply: MessageWriter) => Promise<LinkValue<unknown>>;

export interface Answer {
  readonly parametersSchema: Link<SchemaObject>;
  readonly attachResult: AttachResult;
}

export function answerTo<P extends ValueMap, R extends ValueMap>(
  kind: CallKind<P, R>,
  answer: (
    parameters: NoInfer<P>,
    blobs: { readonly attachments: Reader; readonly attach: Attach },
  ) => Promise<NoInfer<R>>,
): Answer {
  return {
    parametersSchema: kind.parameters.link,
    attachResult: async ({ data: { parameters }, attachments }, reply) => {
      const { data } = await readObject(attachments, parameters.link, kind.parameters);
      const { attach } = reply;
      return attachObject(attach, kind.result, await answer(data, { attachments, attach }));
    },
  };
}

/** why: the platform can cut the text of an error inside a surrogate pair, and an object holds no half of one. */
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).toWellFormed();

/** why: the result is written inside the `try`, as one that cannot be written fails its call like any other. */
async function replyTo(call: Message<Call>, attachResult: AttachResult): Promise<Uint8Array<ArrayBuffer>> {
  const { id } = call.data;
  try {
    const reply = new MessageWriter();
    return reply.encode(replySchema, { id, result: await attachResult(call, reply) });
  } catch (error) {
    return new MessageWriter().encode(replySchema, { id, error: reasonOf(error) });
  }
}

/** why: each call is answered as it is done and not in turn, so a long one holds up none after it. */
function answerEach(channel: Channel, attachResult: AttachResult): Promise<void> {
  const unfinishedCalls = new Set<Promise<void>>();
  return new Promise((resolve) => {
    channel.receive(
      (message) => {
        let call: Message<Call>;
        try {
          call = decodeMessage(message, callSchema);
        } catch {
          // why: there is no telling which call a message that is not one would be answered as, so the
          // channel is closed.
          channel.close();
          return;
        }
        // why: the answer runs after the call is among the unfinished, so that one that closes the
        // channel before it first waits is still waited for.
        const answering = Promise.resolve()
          .then(() => replyTo(call, attachResult))
          .then((reply) => channel.send(reply))
          .finally(() => unfinishedCalls.delete(answering));
        unfinishedCalls.add(answering);
      },
      () => resolve(Promise.allSettled(unfinishedCalls).then(() => {})),
    );
  });
}

export function answerCalls(channel: Channel, answers: Iterable<Answer>): Promise<void> {
  const answersBySchema = new Map<Link<unknown>, Answer>();
  for (const answer of answers) {
    const { parametersSchema } = answer;
    if (answersBySchema.has(parametersSchema))
      throw new Error(`two calls take parameters written to ${parametersSchema}`);
    answersBySchema.set(parametersSchema, answer);
  }
  return answerEach(channel, async (call, reply) => {
    const { descriptor } = new UntypedObject(await readBlob(call.attachments, call.data.parameters.link));
    const answer = answersBySchema.get(descriptor);
    if (answer === undefined) throw new Error(`no call takes parameters written to ${descriptor}`);
    return answer.attachResult(call, reply);
  });
}

export function refuseCalls(channel: Channel, error: unknown): Promise<void> {
  return answerEach(channel, async () => {
    throw error;
  });
}
