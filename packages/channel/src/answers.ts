import {
  DataObject,
  type DataOf,
  encodeObject,
  type Link,
  Reference,
  readObject,
  type SchemaObject,
  type TaggedObject,
} from "@estoc/object";
import { type CallKind, callSchema, replySchema } from "./call.ts";
import type { Channel } from "./channel.ts";
import { decodeMessage, encodeMessage, noSharedBlobs, type SharedBlobs } from "./message.ts";

type WriteResult = (call: DataObject<typeof callSchema>) => Promise<TaggedObject>;

export interface Answer {
  readonly parametersSchema: Link<SchemaObject>;
  writeResult(parameters: TaggedObject): Promise<TaggedObject>;
}

export function answerTo<P extends SchemaObject, R extends SchemaObject>(
  kind: CallKind<P, R>,
  answer: (parameters: DataObject<P>) => Promise<NoInfer<DataOf<R>>>,
): Answer {
  return {
    parametersSchema: kind.parameters.link,
    writeResult: async (parameters) =>
      encodeObject(kind.result, await answer(new DataObject(parameters, kind.parameters))),
  };
}

/** why: the platform can cut the text of an error inside a surrogate pair, and an object holds no half of one. */
const formatReason = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).toWellFormed();

async function replyTo(
  call: DataObject<typeof callSchema>,
  writeResult: WriteResult,
  sharedBlobs: SharedBlobs,
): Promise<Uint8Array<ArrayBuffer>> {
  const { id } = call.data;
  try {
    const result = Reference.fromBlob(await writeResult(call));
    return await encodeMessage(encodeObject(replySchema, { id, result }), sharedBlobs);
  } catch (error) {
    // why: what failed may be the reading of the shared blobs, and a reply that tells of a failure holds all of
    // its closure, so it is written with no question to them.
    return encodeMessage(encodeObject(replySchema, { id, error: formatReason(error) }), noSharedBlobs);
  }
}

function answerEach(channel: Channel, sharedBlobs: SharedBlobs, writeResult: WriteResult): Promise<void> {
  const unfinishedCalls = new Set<Promise<void>>();
  return new Promise((resolve) => {
    channel.receive(
      (message) => {
        // why: the reading of a call is waited for as its answer is, so that a channel that closes while
        // the blobs that both hold are read is done with only once that reading is over.
        const pendingAnswer = decodeMessage(message, callSchema, sharedBlobs)
          .then(
            async (call) => channel.send(await replyTo(call, writeResult, sharedBlobs)),
            // why: the id of a call is read only over a scope that gives its closure, so a message that is
            // not read as a call, as one that leaves out a blob of its closure is not, names no call here
            // to answer with why. The channel is closed.
            () => channel.close(),
          )
          .finally(() => unfinishedCalls.delete(pendingAnswer));
        unfinishedCalls.add(pendingAnswer);
      },
      () => resolve(Promise.allSettled(unfinishedCalls).then(() => {})),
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
  return answerEach(channel, sharedBlobs, async (call) => {
    const parameters = await readObject(call.data.parameters);
    const answer = answersBySchema.get(parameters.type);
    if (answer === undefined) throw new Error(`no call takes parameters written to ${parameters.type}`);
    return answer.writeResult(parameters);
  });
}

export function refuseCalls(channel: Channel, error: unknown): Promise<void> {
  return answerEach(channel, noSharedBlobs, async () => {
    throw error;
  });
}
