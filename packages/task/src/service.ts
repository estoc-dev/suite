import { Closure, DataObject, type SchemaObject, type TaggedObject } from "@estoc/object";
import type { InputReads, RowQuery } from "@estoc/query";

export interface Service {
  readonly answersInCommit: boolean;
  /**
   * must: give as an answer a statement that the program composed itself, and put an object that came from elsewhere
   * inside one, as each answer is committed as a root.
   */
  readonly answersOver: (reads: InputReads) => Promise<readonly TaggedObject[]>;
}

type Answer<Q extends SchemaObject> = (request: DataObject<Q>) => Promise<TaggedObject>;

const answersTo =
  <Q extends SchemaObject>(unansweredRequests: RowQuery<Q>, answer: Answer<Q>): Service["answersOver"] =>
  async (reads) => {
    const answers: TaggedObject[] = [];
    for (const unansweredRequest of await reads.bind(unansweredRequests).readRoots()) {
      // why: read whole before it is answered, so what is caught below is thrown of what the request holds, and a store
      // that fails to be read fails the caller.
      const { root } = await Closure.readFrom(unansweredRequest);
      const request = new DataObject(root, unansweredRequest.schema);
      try {
        answers.push(await answer(request));
      } catch {
        // why: a request may be what a stranger sent, so one that is not answered holds up neither the answers to the
        // others nor the commit that it comes with. It is asked again when the store is next opened.
      }
    }
    return answers;
  };

/**
 * - must: `answer` gives what a `Service` may give, the same object of a request each time, and waits for nothing
 *   outside, as a commit waits for the answers to the requests that come with it, and a request that comes again is
 *   answered again.
 * - must: `unansweredRequests` leaves out a request whose answer is among the `roots`, and tells a request by what the
 *   request holds, as it is read of what comes with a commit apart from what the store holds.
 */
export const commitServiceOver = <Q extends SchemaObject>(
  unansweredRequests: RowQuery<Q>,
  answer: Answer<Q>,
): Service => ({ answersInCommit: true, answersOver: answersTo(unansweredRequests, answer) });

/**
 * - must: `answer` gives what a `Service` may give, and waits for nothing outside, as whoever commits at the host waits
 *   for it.
 * - must: `answer` does no more when it is asked a request twice than when it is asked it once. Two that commit at one
 *   time may each have the request answered, and an answer that was not committed is asked for again.
 * - must: `unansweredRequests` leaves out a request whose answer is among the `roots`, and reads of the `roots` each
 *   request that the user is to have made, as a stranger may send an object of the same schema.
 */
export const headServiceOver = <Q extends SchemaObject>(
  unansweredRequests: RowQuery<Q>,
  answer: Answer<Q>,
): Service => ({ answersInCommit: false, answersOver: answersTo(unansweredRequests, answer) });
