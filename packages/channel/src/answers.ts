import { decodeObject, encodeObject, isValueMap, type Value, type ValueMap } from "@estoc/object";
import { type Call, type CallKind, callSchema, replySchema } from "./call.ts";
import type { Channel } from "./channel.ts";

export type Answer = readonly [name: string, answer: (parameters: Value) => Promise<ValueMap>];

export function answerTo<P extends ValueMap, R extends ValueMap>(
  kind: CallKind<P, R>,
  answer: (parameters: P) => Promise<R>,
): Answer {
  return [
    kind.name,
    (parameters) => {
      if (!isValueMap(parameters)) throw new Error("the parameters of a call are a map");
      return answer(kind.parameters.validate(parameters));
    },
  ];
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** why: the result is written inside the `try`, as one that cannot be written fails its call like any other. */
async function replyTo(call: Call, resultOf: (call: Call) => Promise<ValueMap>): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return encodeObject(replySchema, { id: call.id, result: await resultOf(call) }).bytes;
  } catch (error) {
    return encodeObject(replySchema, { id: call.id, error: reasonOf(error) }).bytes;
  }
}

/** why: each call is answered as it is done and not in turn, so a long one holds up none after it. */
function answerEach(channel: Channel, resultOf: (call: Call) => Promise<ValueMap>): Promise<void> {
  const unfinishedCalls = new Set<Promise<void>>();
  return new Promise((resolve) => {
    channel.receive(
      (message) => {
        let call: Call;
        try {
          call = decodeObject(message, callSchema).data;
        } catch {
          // why: what is not a call has no id to answer under, so the channel is closed.
          channel.close();
          return;
        }
        const answering = replyTo(call, resultOf)
          .then((reply) => channel.send(reply))
          .finally(() => unfinishedCalls.delete(answering));
        unfinishedCalls.add(answering);
      },
      () => resolve(Promise.allSettled(unfinishedCalls).then(() => {})),
    );
  });
}

export function answerCalls(channel: Channel, answers: Iterable<Answer>): Promise<void> {
  const answersByName = new Map(answers);
  return answerEach(channel, ({ name, parameters }) => {
    const answer = answersByName.get(name);
    if (answer === undefined) throw new Error(`there is no call named ${name}`);
    return answer(parameters);
  });
}

export function refuseCalls(channel: Channel, error: unknown): Promise<void> {
  return answerEach(channel, () => {
    throw error;
  });
}
