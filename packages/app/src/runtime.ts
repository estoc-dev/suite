import { encodeBundle } from "@estoc/bundle";
import { type Answer, answerCalls, answerTo, Caller, type Channel, type SharedBlobs } from "@estoc/channel";
import {
  Closure,
  type DataOf,
  encodeObject,
  type Link,
  linkOf,
  Reference,
  readObject,
  SchemaObject,
  Scope,
  schemaRoot,
  setOf,
} from "@estoc/object";
import {
  ascending,
  heldBlobs,
  heldObjects,
  type OrderingField,
  type Queryable,
  QueryableSnapshot,
  type RowQuery,
} from "@estoc/query";
import type { Store } from "@estoc/store";
import { sendableBlobs, Tasks } from "@estoc/task";
import type { ListedAction } from "./action.ts";
import type { App } from "./app.ts";
import {
  actionSchema,
  actionsCall,
  actionTargetSchema,
  blobsCall,
  bundleFileCall,
  growthCall,
  type LinkPageData,
  listSchema,
  listsCall,
  objectsCall,
  orderingFieldSchema,
  pageCall,
  performCall,
  schemasCall,
  snapshotCall,
  sourcesCall,
} from "./calls.ts";
import { GrowthWaits } from "./growth-waits.ts";
import { indexRangeIn, type List } from "./list.ts";
import { heldLinks } from "./store-lists.ts";
import type { Trigger } from "./trigger.ts";

/**
 * - must: `linkOf` reads the field that `order` names, and each row holds another link under it, as the count of
 *   rows is given for the count of links.
 * - why: the link is read by a function and not by the name of the field, as the compiler does not tell what the
 *   data of a schema it is not given holds under a name.
 */
async function linkPageOf<S extends SchemaObject>(
  snapshot: QueryableSnapshot,
  rows: RowQuery<S>,
  order: OrderingField<keyof DataOf<S> & string>,
  linkOf: (data: DataOf<S>) => Reference<unknown>,
  start: number,
  limit: number,
): Promise<LinkPageData> {
  const linkCount = await snapshot.bind(rows).readRootCount();
  const range = indexRangeIn(linkCount, start, limit);
  const pageRows = await snapshot.rowsInOrderOf(rows.orderedBy(order).rowsWithin("index", range.start, range.end));
  return {
    start: range.start,
    linkCount,
    links: pageRows.map(({ data }) => linkOf(data)),
  };
}

const describeList = ({ name, rowSchema, order }: List) =>
  encodeObject(listSchema, {
    name,
    rows: Reference.fromBlob(rowSchema),
    order: order.map(({ field, direction }) =>
      Reference.fromBlob(encodeObject(orderingFieldSchema, { field, isDescending: direction === "descending" })),
    ),
  });

const describeAction = ({ requestSchema, resultSchema, targetSchemas }: ListedAction) =>
  encodeObject(actionSchema, {
    request: Reference.fromBlob(requestSchema),
    result: Reference.fromBlob(resultSchema),
    targets: setOf(
      Object.entries(targetSchemas).flatMap(([field, schema]) =>
        schema === undefined
          ? []
          : [Reference.fromBlob(encodeObject(actionTargetSchema, { field, schema: Reference.fromBlob(schema) }))],
      ),
    ),
  });

// why: a call fails where the page refuses it or its channel closed, and neither leaves the runtime
// anything to do.
function tellRevision(growthCaller: Caller, revision: number): void {
  growthCaller.call(growthCall, { revision }).catch(() => {});
}

/**
 * must: a page is given the whole of the store, Secrets as well, and has any of the actions of the app
 * performed on any request, so serve only pages whose user is inside the boundary that the store is in.
 */
export class Runtime {
  readonly #answers: readonly Answer[];
  readonly #growthReceivers = new Set<(revision: number) => void>();
  readonly #store: Store;
  readonly #storeBlobs: SharedBlobs;
  readonly #tasks: Tasks;
  readonly #triggers: readonly Trigger[];

  /**
   * - must: `queryable` was made with a table of the functions of `app`.
   * - must: the store of `queryable` is what `Tasks` asks for, as the lists of `app` read its records.
   * - must: what is written to its store and is to be told to pages and triggers is written by the actions of
   *   this runtime, since a batch that is put another way is told to none of them.
   */
  constructor(queryable: Queryable, { lists, actions, triggers }: App) {
    const { store } = queryable;
    this.#store = store;
    this.#triggers = triggers;
    const listsByName = new Map<string, List>();
    for (const list of lists) {
      if (listsByName.has(list.name)) throw new Error(`two lists are named ${list.name}`);
      listsByName.set(list.name, list);
    }
    const actionsByRequestSchema = new Map<Link<unknown>, ListedAction>();
    for (const action of actions) {
      const { link } = action.requestSchema;
      if (actionsByRequestSchema.has(link)) throw new Error(`two actions take a request written to ${link}`);
      actionsByRequestSchema.set(link, action);
    }
    // why: a page reads a blob of the store by a call, so a blob of the store is one that both ends hold.
    this.#storeBlobs = {
      scope: new Scope((link) => store.get(link)),
      isKnownToHold: async (link) => (await store.get(link)) !== undefined,
    };
    const snapshotAt = async (revision: number) => new QueryableSnapshot(queryable, await store.snapshotAt(revision));
    // why: told as each batch is put and not as an action answers, since an action that fails may
    // have written before it did.
    const tasks = new Tasks(queryable, Date.now, (revision) => {
      for (const tell of this.#growthReceivers) tell(revision);
    });
    this.#tasks = tasks;
    this.#answers = [
      answerTo(blobsCall, async ({ data: { digests } }) => {
        // why: one at a time, as the store may be released once this has answered, which it has as soon as one
        // read fails.
        const blobs = await Array.fromAsync(digests, (digest) => store.get(linkOf(digest)));
        return { blobs: setOf(blobs.flatMap((blob) => (blob === undefined ? [] : [blob.bytes]))) };
      }),
      // why: a page asks for the file to hand it to another party, so it is refused what is not sent,
      // though the page reads each of those blobs by the call above.
      answerTo(bundleFileCall, async (parameters) => {
        const root = await readObject(parameters.data.root);
        const { blobs } = await Closure.readFrom(root);
        return { file: encodeBundle(root.link, sendableBlobs(blobs.values())) };
      }),
      answerTo(listsCall, async () => ({ lists: lists.map((list) => Reference.fromBlob(describeList(list))) })),
      answerTo(snapshotCall, async () => ({ revision: (await store.snapshot()).revision })),
      answerTo(pageCall, async ({ data: { revision, list: name, start, limit } }) => {
        const list = listsByName.get(name);
        if (list === undefined) throw new Error(`there is no list named ${name}`);
        const { rows, ...rest } = await list.page(await snapshotAt(revision), start, limit);
        return { ...rest, rows: rows.map((row) => Reference.fromBlob(row)) };
      }),
      answerTo(objectsCall, async (parameters) => {
        const { revision, schema, start, limit } = parameters.data;
        const objects = heldBlobs.rowsOf(new SchemaObject(await readObject(schema)));
        return linkPageOf(
          await snapshotAt(revision),
          objects.linkRows(),
          ascending("link"),
          ({ link }) => link,
          start,
          limit,
        );
      }),
      answerTo(schemasCall, async ({ data: { revision, start, limit } }) => {
        const rows = heldObjects.objectRows().rowsWhere("schema", schemaRoot.link);
        return linkPageOf(await snapshotAt(revision), rows, ascending("object"), ({ object }) => object, start, limit);
      }),
      answerTo(sourcesCall, async ({ data: { revision, target, start, limit } }) => {
        const rows = heldLinks.rowsWhere("target", target.link);
        return linkPageOf(await snapshotAt(revision), rows, ascending("source"), ({ source }) => source, start, limit);
      }),
      answerTo(actionsCall, async () => ({
        actions: actions.map((action) => Reference.fromBlob(describeAction(action))),
      })),
      answerTo(performCall, async (parameters) => {
        const requestObject = await readObject(parameters.data.request);
        const action = actionsByRequestSchema.get(requestObject.type);
        if (action === undefined) throw new Error(`no action takes a request written to ${requestObject.type}`);
        const { result, commits } = await action.perform(tasks, requestObject);
        const held = await store.snapshot();
        // why: one at a time, so that no read goes on once one has failed and this has answered.
        const committedBlobs = await Array.fromAsync(commits, (link) => held.readBlob(link));
        return { result: Reference.fromBlob(result), commits: committedBlobs.map((blob) => Reference.fromBlob(blob)) };
      }),
    ];
  }

  serve(channel: Channel): Promise<void> {
    return answerCalls(channel, this.#answers, this.#storeBlobs);
  }

  /**
   * why: the page is told the revision as it joins as well, so that what was written before it joined
   * and after it last read is not left untold.
   */
  async tellOfGrowth(channel: Channel): Promise<void> {
    const growthCaller = new Caller(channel);
    const tell = (revision: number) => tellRevision(growthCaller, revision);
    this.#growthReceivers.add(tell);
    try {
      tell((await this.#store.snapshot()).revision);
    } catch {
      // why: a page whose channel is open takes it that it was told what the store held as it joined,
      // so the channel to one that cannot be told closes.
      channel.close();
    }
    await growthCaller.isToldOfClose;
    this.#growthReceivers.delete(tell);
  }

  /**
   * - why: a page is told the revision as it joins and the triggers are told none as they start, since each batch
   *   that an action of this runtime puts after this began is told, so a trigger that asks past the revision of a
   *   reading it took of its host misses none of those.
   * - why: the triggers are told until the last of them ends or `signal` aborts, and not until this is done,
   *   since this is done at the first of them to fail, and the others run on.
   */
  async runTriggers(signal: AbortSignal): Promise<void> {
    const growthWaits = new GrowthWaits();
    const stopError = new Error("the triggers were stopped");
    const tell = (revision: number) => growthWaits.tell(revision);
    const stopTelling = () => {
      signal.removeEventListener("abort", stopTelling);
      this.#growthReceivers.delete(tell);
      growthWaits.end(stopError);
    };
    this.#growthReceivers.add(tell);
    if (signal.aborted) stopTelling();
    else signal.addEventListener("abort", stopTelling);
    // why: the host refuses and not the waits alone, since the waits give a revision that the store had grown to
    // though they have ended, and a trigger that was given it after `signal` aborted would have an action begun.
    const refuseOnceAborted = () => {
      if (signal.aborted) throw stopError;
    };
    // why: async, so a trigger that throws before it returns a promise fails its own run and the ones listed
    // after it are started.
    const runs = this.#triggers.map(async (trigger) => {
      await trigger.run(
        {
          reading: async () => {
            refuseOnceAborted();
            return this.#tasks.reading();
          },
          revisionPast: async (revision) => {
            refuseOnceAborted();
            return growthWaits.revisionPast(revision);
          },
          perform: async (request) => {
            refuseOnceAborted();
            await trigger.action.perform(this.#tasks, encodeObject(trigger.action.requestSchema, request));
          },
        },
        signal,
      );
    });
    const tellingEnd = Promise.allSettled(runs).then(stopTelling);
    await Promise.all(runs);
    // why: each of them has ended where none failed, so this is not done while the run is still told.
    await tellingEnd;
  }
}
