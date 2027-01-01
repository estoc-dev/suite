import type { DataObject, SchemaObject, TaggedObject } from "@estoc/object";
import type { InputReads, RowQuery } from "@estoc/query";

export interface Service {
  readonly answersOver: (reads: InputReads) => Promise<readonly TaggedObject[]>;
}

/**
 * - must: `answer` tells of what its request leads to alone, gives the same object of it each time and waits for
 *   nothing outside, as a commit waits for the answers to the requests that come with it, and a request that comes
 *   again is answered again.
 * - must: `unansweredRequests` leaves out a request whose answer is among the `roots`, and tells a request by what the
 *   request holds, as it is read of what comes with a commit apart from what the store holds.
 */
export const serviceOver = <Q extends SchemaObject>(
  unansweredRequests: RowQuery<Q>,
  answer: (request: DataObject<Q>) => Promise<TaggedObject>,
): Service => ({
  async answersOver(reads) {
    const answers: TaggedObject[] = [];
    for (const request of await reads.bind(unansweredRequests).readRoots()) {
      try {
        answers.push(await answer(request));
      } catch {
        // why: a request may be what a stranger sent, so one that is not answered holds up neither the answers to the
        // others nor the commit that it comes with. It is asked again when the store is next opened.
      }
    }
    return answers;
  },
});
