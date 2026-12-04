import { type Answer, answerCalls, answerTo, Caller, type Channel } from "@estoc/channel";
import { encodeObject, itself, type Link, LinkValue, linkOf, objectFormat } from "@estoc/object";
import { heldObjects, type Store, Tasks, type UniformCollection } from "@estoc/store";
import type { ListedAction } from "./action.ts";
import type { App } from "./app.ts";
import {
  actionSchema,
  actionsCall,
  blobCall,
  growthCall,
  type LinkPageData,
  listSchema,
  listsCall,
  objectsCall,
  pageCall,
  performCall,
  sourcesCall,
} from "./calls.ts";
import { type List, stretchIn } from "./list.ts";
import { heldLinks } from "./store-lists.ts";
import { ToldBlobCounts } from "./told-blob-counts.ts";
import type { Trigger } from "./trigger.ts";

/** why: each row holds another link under `field`, so the count of rows is the count of links. */
async function linkPageOf<N extends string>(
  rows: UniformCollection<{ readonly [K in N]: LinkValue<unknown> }>,
  field: N,
  start: number,
  limit: number,
): Promise<LinkPageData> {
  const linkCount = await rows.memberCount();
  const stretch = stretchIn(linkCount, start, limit);
  const shown = await rows.orderedBy(field).rowsFrom(stretch.start, stretch.count);
  return {
    start: stretch.start,
    linkCount,
    blobCount: rows.blobCount,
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

  /** must: `store` was made with a table of the functions of `app`. */
  constructor(store: Store, { lists, actions, triggers }: App) {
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
        encodeObject(listSchema, { name, rows: new LinkValue(rowSchema.link), order: [...order] }).bytes,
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
    const snapshotOf = (blobCount: number | undefined) =>
      blobCount === undefined ? store.snapshot() : store.snapshotAt(blobCount);
    // why: told as each batch is put and not as an action answers, since an action that fails may
    // have written before it did.
    const tasks = new Tasks(store, Date.now, (blobCount) => {
      for (const tell of this.#growthReceivers) tell(blobCount);
    });
    this.#tasks = tasks;
    this.#answers = [
      answerTo(blobCall, async ({ link: { link } }) => {
        const bytes = (await store.get(link)) ?? schemaBlobs.get(link);
        return bytes === undefined ? {} : { bytes };
      }),
      answerTo(listsCall, async () => ({ lists: listDescriptions })),
      answerTo(pageCall, async ({ list: name, start, limit, blobCount }) => {
        const list = listsByName.get(name);
        if (list === undefined) throw new Error(`there is no list named ${name}`);
        return list.page(store, await snapshotOf(blobCount), start, limit);
      }),
      answerTo(objectsCall, async ({ schema, start, limit, blobCount }) => {
        const rows = heldObjects.rowsWhere("schema", schema).boundTo(await snapshotOf(blobCount));
        return linkPageOf(rows, "object", start, limit);
      }),
      answerTo(sourcesCall, async ({ target, start, limit, blobCount }) => {
        const rows = heldLinks.rowsWhere("target", target).boundTo(await snapshotOf(blobCount));
        return linkPageOf(rows, "source", start, limit);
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
   *   that is put after this began is told, so a trigger that asks past the count of a reading it took of its
   *   host misses none.
   * - why: the triggers are told until `signal` aborts and not until this is done, since this is done at the
   *   first of them to fail, and the others run on.
   */
  async runTriggers(signal: AbortSignal): Promise<void> {
    const toldBlobCounts = new ToldBlobCounts();
    const tell = (blobCount: number) => toldBlobCounts.tell(blobCount);
    const stop = () => {
      this.#growthReceivers.delete(tell);
      toldBlobCounts.end(new Error("the triggers stopped before the store grew"));
    };
    this.#growthReceivers.add(tell);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
    await Promise.all(
      // why: async, so a trigger that throws before it returns a promise fails its own run and the ones listed
      // after it are started.
      this.#triggers.map(async (trigger) => {
        await trigger.run(
          {
            reading: () => this.#tasks.reading(),
            blobCountPast: (blobCount) => toldBlobCounts.blobCountPast(blobCount),
            perform: async (request) => {
              await trigger.action.perform(this.#tasks, request);
            },
          },
          signal,
        );
      }),
    );
  }
}
