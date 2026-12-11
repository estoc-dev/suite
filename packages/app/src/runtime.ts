import { encodeBundle } from "@estoc/bundle";
import { type Answer, answerCalls, answerTo, Caller, type Channel } from "@estoc/channel";
import type { CollectionQueryable, Source } from "@estoc/collection";
import { encodeObject, itself, type Link, LinkValue, linkOf, objectFormat } from "@estoc/object";
import { ascending, heldObjects, type Rows } from "@estoc/query";
import { type Store, sendableBlobs } from "@estoc/store";
import { Tasks } from "@estoc/task";
import type { ListedAction } from "./action.ts";
import type { App } from "./app.ts";
import {
  actionSchema,
  actionsCall,
  blobCall,
  bundleFileCall,
  growthCall,
  type LinkPageData,
  listSchema,
  listsCall,
  objectsCall,
  orderingFieldSchema,
  pageCall,
  performCall,
  sourcesCall,
} from "./calls.ts";
import { GrowthWaits } from "./growth-waits.ts";
import { indexRangeIn, type List } from "./list.ts";
import { heldLinks } from "./store-lists.ts";
import type { Trigger } from "./trigger.ts";

/** why: each row holds another link under `field`, so the count of rows is the count of links. */
async function linkPageOf<N extends string>(
  snapshot: Source,
  rows: Rows<{ readonly [K in N]: LinkValue<unknown> }>,
  field: N,
  start: number,
  limit: number,
): Promise<LinkPageData> {
  const linkCount = await snapshot.memberCountOf(rows);
  const range = indexRangeIn(linkCount, start, limit);
  const shown = await snapshot.rowsInOrderOf(
    rows.orderedBy(ascending(field)).rowsWithin("index", range.start, range.end),
  );
  return {
    start: range.start,
    linkCount,
    blobCount: snapshot.blobCount,
    links: shown.map(({ data }) => data[field]),
  };
}

// why: a call fails where the page refuses it or its channel closed, and neither leaves the runtime
// anything to do.
function tellBlobCount(growthCaller: Caller, blobCount: number): void {
  growthCaller.call(growthCall, { blobCount }).catch(() => {});
}

/**
 * must: a page is given the whole of the store, Secrets as well, and has any of the actions of the app
 * performed on any request, so serve only pages whose user is inside the boundary that the store is in.
 */
export class Runtime {
  readonly #answers: readonly Answer[];
  readonly #growthReceivers = new Set<(blobCount: number) => void>();
  readonly #store: Store;
  readonly #tasks: Tasks;
  readonly #triggers: readonly Trigger[];

  /**
   * - must: `queryable` was made with a table of the functions of `app`.
   * - must: what is written to its store and is to be told to pages and triggers is written by the actions of
   *   this runtime, since a batch that is put another way is told to none of them.
   */
  constructor(queryable: CollectionQueryable, { lists, actions, triggers }: App) {
    const { store } = queryable;
    this.#store = store;
    this.#triggers = triggers;
    const listsByName = new Map<string, List>();
    for (const list of lists) {
      if (listsByName.has(list.name)) throw new Error(`two lists are named ${list.name}`);
      listsByName.set(list.name, list);
    }
    const listDescriptions = Array.from(
      listsByName.values(),
      ({ name, rowSchema, order }) =>
        encodeObject(listSchema, {
          name,
          rows: new LinkValue(rowSchema.link),
          order: order.map(
            ({ field, direction }) =>
              encodeObject(orderingFieldSchema, { field, isDescending: direction === "descending" }).bytes,
          ),
        }).bytes,
    );
    const actionsByRequestSchema = new Map<Link<unknown>, ListedAction>();
    for (const action of actions) {
      const { link } = action.requestSchema;
      if (actionsByRequestSchema.has(link)) throw new Error(`two actions take a request written to ${link}`);
      actionsByRequestSchema.set(link, action);
    }
    const actionDescriptions = actions.map(
      ({ requestSchema, resultSchema, targetSchemas }) =>
        encodeObject(actionSchema, {
          request: new LinkValue(requestSchema.link),
          result: new LinkValue(resultSchema.link),
          targetSchemas: Object.fromEntries(
            Object.entries(targetSchemas).flatMap(([field, schema]) =>
              schema === undefined ? [] : [[field, new LinkValue(schema.link)]],
            ),
          ),
        }).bytes,
    );
    // why: rows, requests and results are not written to the store, yet a page reads their schemas to
    // show them, and the schema of what a field takes to say which objects fit.
    const shownSchemas = [
      ...Array.from(listsByName.values(), ({ rowSchema }) => rowSchema),
      ...actions.flatMap(({ requestSchema, resultSchema, targetSchemas }) => [
        requestSchema,
        resultSchema,
        ...Object.values(targetSchemas).filter((schema) => schema !== undefined),
      ]),
    ];
    const schemaBlobs = new Map<Link<unknown>, Uint8Array>(
      shownSchemas.flatMap(({ blobs }) => blobs.map((bytes) => [linkOf(bytes), bytes])),
    );
    const snapshotOf = async (blobCount: number | undefined) =>
      queryable.sourceAt(
        await (blobCount === undefined ? queryable.store.snapshot() : queryable.store.snapshotAt(blobCount)),
      );
    // why: told as each batch is put and not as an action answers, since an action that fails may
    // have written before it did.
    const tasks = new Tasks(queryable, Date.now, (blobCount) => {
      for (const tell of this.#growthReceivers) tell(blobCount);
    });
    this.#tasks = tasks;
    this.#answers = [
      answerTo(blobCall, async ({ link: { link } }) => {
        const bytes = (await store.get(link)) ?? schemaBlobs.get(link);
        return bytes === undefined ? {} : { bytes };
      }),
      // why: a page asks for the file to hand it to another party, so it is refused what is not sent,
      // though the page reads each of those blobs by the call above.
      answerTo(bundleFileCall, async ({ root: { link } }) => ({
        file: encodeBundle(link, sendableBlobs((await store.closure(link)).values())),
      })),
      answerTo(listsCall, async () => ({ lists: listDescriptions })),
      answerTo(pageCall, async ({ list: name, start, limit, blobCount }) => {
        const list = listsByName.get(name);
        if (list === undefined) throw new Error(`there is no list named ${name}`);
        return list.page(store, await snapshotOf(blobCount), start, limit);
      }),
      answerTo(objectsCall, async ({ schema, start, limit, blobCount }) => {
        const rows = heldObjects.rowsWhere("schema", schema);
        return linkPageOf(await snapshotOf(blobCount), rows, "object", start, limit);
      }),
      answerTo(sourcesCall, async ({ target, start, limit, blobCount }) => {
        const rows = heldLinks.rowsWhere("target", target);
        return linkPageOf(await snapshotOf(blobCount), rows, "source", start, limit);
      }),
      answerTo(actionsCall, async () => ({ actions: actionDescriptions })),
      answerTo(performCall, async ({ request }) => {
        const { schema, data } = objectFormat.decode(request);
        const requestSchema = schema === itself ? linkOf(request) : schema;
        const action = actionsByRequestSchema.get(requestSchema);
        if (action === undefined) throw new Error(`no action takes a request written to ${requestSchema}`);
        const { result, commits } = await action.perform(tasks, data);
        return { result: result.bytes, commits: commits.map((link) => new LinkValue(link)) };
      }),
    ];
  }

  serve(channel: Channel): Promise<void> {
    return answerCalls(channel, this.#answers);
  }

  /**
   * why: the page is told the count as it joins as well, so that what was written before it joined
   * and after it last read is not left untold.
   */
  async tellOfGrowth(channel: Channel): Promise<void> {
    const growthCaller = new Caller(channel);
    const tell = (blobCount: number) => tellBlobCount(growthCaller, blobCount);
    this.#growthReceivers.add(tell);
    try {
      tell((await this.#store.snapshot()).blobCount);
    } catch {
      // why: a page whose channel is open takes it that it was told what the store held as it joined,
      // so the channel to one that cannot be told closes.
      channel.close();
    }
    await growthCaller.isToldOfClose;
    this.#growthReceivers.delete(tell);
  }

  /**
   * - why: a page is told the count as it joins and the triggers are told none as they start, since each batch
   *   that an action of this runtime puts after this began is told, so a trigger that asks past the count of a
   *   reading it took of its host misses none of those.
   * - why: the triggers are told until the last of them ends or `signal` aborts, and not until this is done,
   *   since this is done at the first of them to fail, and the others run on.
   */
  async runTriggers(signal: AbortSignal): Promise<void> {
    const growthWaits = new GrowthWaits();
    const stopError = new Error("the triggers were stopped");
    const tell = (blobCount: number) => growthWaits.tell(blobCount);
    const stopTelling = () => {
      signal.removeEventListener("abort", stopTelling);
      this.#growthReceivers.delete(tell);
      growthWaits.end(stopError);
    };
    this.#growthReceivers.add(tell);
    if (signal.aborted) stopTelling();
    else signal.addEventListener("abort", stopTelling);
    // why: the host refuses and not the waits alone, since the waits give a count that the store had grown past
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
          blobCountPast: async (blobCount) => {
            refuseOnceAborted();
            return growthWaits.blobCountPast(blobCount);
          },
          perform: async (request) => {
            refuseOnceAborted();
            await trigger.action.perform(this.#tasks, request);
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
