import {
  DataObject,
  type DataWithTargetsOf,
  encodeObject,
  type Link,
  type SchemaObject,
  type TaggedObject,
} from "@estoc/object";
import { type CallKind, callSchema, replySchema } from "./call.ts";
import type { Channel } from "./channel.ts";
import { encodeMessage, noSharedBlobs, ReceivedMessage, type SharedBlobs } from "./message.ts";

type WriteResult = (call: ReceivedMessage<typeof callSchema>, channelClose: AbortSignal) => Promise<TaggedObject>;

export interface Answer {
  readonly parametersSchema: Link<SchemaObject>;
  writeResult(parameters: TaggedObject, channelClose: AbortSignal): Promise<TaggedObject>;
}

/**
 * must: an `answer` that waits for what may not come ends once `channelClose` aborts, which it may have done
 * before the `answer` is called, as the calls of a channel are done with only once each of its answers has ended.
 */
export function answerTo<P extends SchemaObject, R extends SchemaObject>(
  kind: CallKind<P, R>,
  answer: (parameters: DataObject<P>, channelClose: AbortSignal) => Promise<NoInfer<DataWithTargetsOf<R>>>,
): Answer {
  return {
    parametersSchema: kind.parameters.link,
    writeResult: async (parameters, channelClose) =>
      encodeObject(kind.result, await answer(new DataObject(parameters, kind.parameters), channelClose)),
  };
}

/** why: the platform can cut the text of an error inside a surrogate pair, and an object holds no half of one. */
const formatReason = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).toWellFormed();

async function replyTo(
  call: ReceivedMessage<typeof callSchema>,
  writeResult: WriteResult,
  sharedBlobs: SharedBlobs,
  channelClose: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const { id } = call.data;
  try {
    const result = await writeResult(call, channelClose);
    return await encodeMessage(encodeObject(replySchema, { id, result }), sharedBlobs);
  } catch (error) {
    // why: what failed may be the reading of the shared blobs, for the call or for the result, and a reply that
    // tells of a failure holds all of its closure, so it is written with no question to them.
    return encodeMessage(encodeObject(replySchema, { id, error: formatReason(error) }), noSharedBlobs);
  }
}

function answerEach(channel: Channel, sharedBlobs: SharedBlobs, writeResult: WriteResult): Promise<void> {
  const unfinishedCalls = new Set<Promise<void>>();
  const channelClose = new AbortController();
  return new Promise((resolve) => {
    channel.receive(
      (message) => {
        let call: ReceivedMessage<typeof callSchema>;
        try {
          call = new ReceivedMessage(message, callSchema, sharedBlobs);
        } catch {
          // why: an answer names the id of a message that fits the Call schema whole, so what does not fit is given
          // none.
          channel.close();
          return;
        }
        // why: the reading of a call is waited for as its answer is, so that a channel that closes while
        // the blobs that both hold are read is done with only once that reading is over.
        const pendingAnswer = replyTo(call, writeResult, sharedBlobs, channelClose.signal)
          .then((reply) => channel.send(reply))
          .finally(() => unfinishedCalls.delete(pendingAnswer));
        unfinishedCalls.add(pendingAnswer);
      },
      () => {
        channelClose.abort();
        resolve(Promise.allSettled(unfinishedCalls).then(() => {}));
      },
    );
  });
}

export function answerCalls(
  channel: Channel,
  answers: Iterable<Answer>,
  sharedBlobs: SharedBlobs = noSharedBlobs,
): Promise<void> {
  const answersBySchema = new Map<Link<unknown>, Answer>();
  for (const answer of answers) {
    const { parametersSchema } = answer;
    if (answersBySchema.has(parametersSchema))
      throw new Error(`two calls take parameters written to ${parametersSchema}`);
    answersBySchema.set(parametersSchema, answer);
  }
  return answerEach(channel, sharedBlobs, async (message, channelClose) => {
    const call = await message.readObject();
    const parameters = await call.readLinkedObject(call.data.parameters.link);
    const answer = answersBySchema.get(parameters.type);
    if (answer === undefined) throw new Error(`no call takes parameters written to ${parameters.type}`);
    return answer.writeResult(parameters, channelClose);
  });
}

export function refuseCalls(channel: Channel, error: unknown): Promise<void> {
  return answerEach(channel, noSharedBlobs, async () => {
    throw error;
  });
}
