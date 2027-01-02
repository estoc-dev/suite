import { Closure, DataObject, type SchemaObject, type TaggedObject } from "@estoc/object";
import type { InputReads, RowQuery } from "@estoc/query";
import type { UnixMilliseconds } from "@estoc/schema";
import type { Clock } from "./reading.ts";

export type Attempt = (clock: Clock) => Promise<TaggedObject>;

/**
 * must: give as an answer, and as the outcome of an attempt, a statement that the program composed itself, and put an
 * object that came from elsewhere inside one, as each is committed as a root.
 */
export interface Service {
  /** must: wait for nothing outside, as the roots that `requests` are read of are committed once this has answered. */
  readonly answersInCommit: (requests: InputReads, held: InputReads) => Promise<readonly TaggedObject[]>;
  /** must: start nothing here, as each attempt is made once the request that it is for is committed. */
  readonly attemptsAfterCommit: (requests: InputReads) => Promise<readonly Attempt[]>;
  readonly answersAtOpening: (held: InputReads, clock: Clock) => Promise<readonly TaggedObject[]>;
}

const giveNone = async () => [];

/** why: read whole before it is given to an `answer`, so what an `answer` throws is not that a store fails to be read. */
async function readWhole<S extends SchemaObject>(object: DataObject<S>): Promise<DataObject<S>> {
  const { root } = await Closure.readFrom(object);
  return new DataObject(root, object.schema);
}

const readWholeRows = async <S extends SchemaObject>(rows: RowQuery<S>, input: InputReads): Promise<DataObject<S>[]> =>
  Array.fromAsync(await input.bind(rows).readRoots(), (row) => readWhole(row));

async function answersGivenBy(answer: () => Promise<TaggedObject>): Promise<TaggedObject[]> {
  try {
    return [await answer()];
  } catch {
    // why: a request may be what a stranger sent, so one that is not answered holds up neither the answers to the
    // others nor the commit that it comes with. It is asked again when the store is next opened.
    return [];
  }
}

/**
 * - must: `answer` gives the same object of a request each time, as a request that comes again is answered again.
 * - must: `unansweredRequests` tells a request by what the request holds, as it is read of what comes with a commit
 *   apart from what the store holds.
 */
export function recomputableService<Q extends SchemaObject>(
  unansweredRequests: RowQuery<Q>,
  answer: (request: DataObject<Q>) => Promise<TaggedObject>,
): Service {
  const answersOver = async (input: InputReads) => {
    const requests = await readWholeRows(unansweredRequests, input);
    return (await Array.fromAsync(requests, (request) => answersGivenBy(() => answer(request)))).flat();
  };
  return { answersInCommit: answersOver, attemptsAfterCommit: giveNone, answersAtOpening: answersOver };
}

/**
 * - must: `unansweredRequests` is of the `roots`, as a stranger may send a request and a commit that brings one which is
 *   not answered fails.
 * - must: `answer` gives the same object whichever of the rows that `heldRowsFor` reads for the request it is given.
 */
export const singleAnswerService = <Q extends SchemaObject, H extends SchemaObject>(
  unansweredRequests: RowQuery<Q>,
  heldRowsFor: (request: DataObject<Q>) => Promise<RowQuery<H>>,
  answer: (request: DataObject<Q>, heldRow: DataObject<H>) => Promise<TaggedObject>,
): Service => ({
  async answersInCommit(requests, held) {
    return Array.fromAsync(await readWholeRows(unansweredRequests, requests), async (request) => {
      const heldRows = await heldRowsFor(request);
      const [heldRow] = await held.bind(heldRows).readRoots();
      if (heldRow === undefined)
        throw new Error(`${request.link} is not answered, as the store has no ${heldRows.rowSchema.title} for it`);
      return answer(request, await readWhole(heldRow));
    });
  },
  attemptsAfterCommit: giveNone,
  answersAtOpening: giveNone,
});

/**
 * - must: `unansweredRequests` is of the `roots`, as a stranger may send a request and what is attempted reaches others.
 * - must: `attempt` gives an outcome where what it attempts fails as well, as a request whose attempt throws has none
 *   until the store is next opened.
 * - must: `outcomeOfLostAttempt` says that what came of the attempt is not known, as it is asked of a request whose
 *   attempt may have been made, in part or whole, when the store was closed.
 */
export const singleAttemptService = <Q extends SchemaObject>(
  unansweredRequests: RowQuery<Q>,
  attempt: (request: DataObject<Q>, clock: Clock) => Promise<TaggedObject>,
  outcomeOfLostAttempt: (request: DataObject<Q>, at: UnixMilliseconds) => TaggedObject,
): Service => ({
  answersInCommit: giveNone,
  async attemptsAfterCommit(requests) {
    const newRequests = await readWholeRows(unansweredRequests, requests);
    return newRequests.map((request) => (clock) => attempt(request, clock));
  },
  async answersAtOpening(held, clock) {
    const lostRequests = await readWholeRows(unansweredRequests, held);
    return lostRequests.map((request) => outcomeOfLostAttempt(request, clock()));
  },
});
