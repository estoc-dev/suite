import { Closure, DataObject, type SchemaObject, type TaggedObject } from "@estoc/object";
import type { InputReads, RowQuery } from "@estoc/query";

export interface Service {
  /**
   * must: give as an answer a statement that the program composed itself, and put an object that came from elsewhere
   * inside one, as each answer is committed as a root.
   */
  readonly answersOver: (requests: InputReads, held: InputReads) => Promise<readonly TaggedObject[]>;
}

/** why: read whole before it is given to an `answer`, so what an `answer` throws is not that a store fails to be read. */
async function readWhole<S extends SchemaObject>(object: DataObject<S>): Promise<DataObject<S>> {
  const { root } = await Closure.readFrom(object);
  return new DataObject(root, object.schema);
}

async function answersGivenBy(answer: () => Promise<TaggedObject>): Promise<TaggedObject[]> {
  try {
    return [await answer()];
  } catch {
    // why: a request may be what a stranger sent, so one that is not answered holds up neither the answers to the
    // others nor the commit that it comes with. It is asked again when the store is next opened.
    return [];
  }
}

const serviceAnswering = <Q extends SchemaObject>(
  unansweredRequests: RowQuery<Q>,
  answersTo: (request: DataObject<Q>, held: InputReads) => Promise<TaggedObject[]>,
): Service => ({
  async answersOver(requests, held) {
    const unreadRequests = await requests.bind(unansweredRequests).readRoots();
    const answers = await Array.fromAsync(unreadRequests, async (unreadRequest) =>
      answersTo(await readWhole(unreadRequest), held),
    );
    return answers.flat();
  },
});

/**
 * - must: `answer` gives what a `Service` may give, the same object of a request each time, and waits for nothing
 *   outside, as a commit waits for the answers to the requests that come with it, and a request that comes again is
 *   answered again.
 * - must: `unansweredRequests` leaves out a request whose answer is among the `roots`, and tells a request by what the
 *   request holds, as it is read of what comes with a commit apart from what the store holds.
 * - must: `unansweredRequests` reads of the `roots` each request that the user is to have made, as a stranger may send
 *   an object of the same schema.
 */
export const serviceOver = <Q extends SchemaObject>(
  unansweredRequests: RowQuery<Q>,
  answer: (request: DataObject<Q>) => Promise<TaggedObject>,
): Service => serviceAnswering(unansweredRequests, (request) => answersGivenBy(() => answer(request)));

/**
 * - must: give for `unansweredRequests` and `answer` what `serviceOver` takes, and an `answer` that gives the same
 *   object for a request whichever of the rows that `heldRowsFor` reads for it is given.
 * - must: allow for a request that has no answer, as one has none when the store holds no row for it before the commit
 *   that it comes with. It is asked again when the store is next opened, and not once such a row is committed.
 */
export const serviceWithHeldRow = <Q extends SchemaObject, H extends SchemaObject>(
  unansweredRequests: RowQuery<Q>,
  heldRowsFor: (request: DataObject<Q>) => RowQuery<H>,
  answer: (request: DataObject<Q>, heldRow: DataObject<H>) => Promise<TaggedObject>,
): Service =>
  serviceAnswering(unansweredRequests, async (request, held) => {
    const [unreadHeldRow] = await held.bind(heldRowsFor(request)).readRoots();
    if (unreadHeldRow === undefined) return [];
    const heldRow = await readWhole(unreadHeldRow);
    return answersGivenBy(() => answer(request, heldRow));
  });
