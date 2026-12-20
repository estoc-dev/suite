import { encodeBundle } from "@estoc/bundle";
import { type Answer, type Attach, answerCalls, answerTo, attachObject, Caller, type Channel } from "@estoc/channel";
import {
  type Blob,
  Closure,
  DataObject,
  type DataOf,
  type Link,
  LinkValue,
  type Reader,
  readBlob,
  SchemaObject,
  schemaRoot,
  setOf,
  TaggedObject,
} from "@estoc/object";
import {
  ascending,
  heldBlobs,
  heldObjects,
  type OrderingField,
  type Queryable,
  QueryableSnapshot,
  type Rows,
} from "@estoc/query";
import { type Store, sendableBlobs } from "@estoc/store";
import { Tasks } from "@estoc/task";
import type { ListedAction } from "./action.ts";
import type { App } from "./app.ts";
import {
  actionSchema,
  actionsCall,
  actionTargetSchema,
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
  schemasCall,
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
  rows: Rows<S>,
  order: OrderingField<keyof DataOf<S> & string>,
  linkOf: (data: DataOf<S>) => LinkValue<unknown>,
  start: number,
  limit: number,
): Promise<LinkPageData> {
  const linkCount = await snapshot.rowCountOf(rows);
  const range = indexRangeIn(linkCount, start, limit);
  const pageRows = await snapshot.rowsInOrderOf(rows.orderedBy(order).rowsWithin("index", range.start, range.end));
  return {
    start: range.start,
    linkCount,
    revision: snapshot.revision,
    links: pageRows.map(({ data }) => linkOf(data)),
  };
}

const attachList = (attach: Attach, { name, rowSchema, order }: List) =>
  attachObject(attach, listSchema, {
    name,
    rows: new LinkValue(rowSchema.link),
    order: order.map(({ field, direction }) =>
      attachObject(attach, orderingFieldSchema, { field, isDescending: direction === "descending" }),
    ),
  });

const attachAction = (attach: Attach, { requestSchema, resultSchema, targetSchemas }: ListedAction) =>
  attachObject(attach, actionSchema, {
    request: new LinkValue(requestSchema.link),
    result: new LinkValue(resultSchema.link),
    targets: setOf(
      Object.entries(targetSchemas).flatMap(([field, schema]) =>
        schema === undefined
          ? []
          : [attachObject(attach, actionTargetSchema, { field, schema: new LinkValue(schema.link) })],
      ),
    ),
  });

// why: a call fails where the page refuses it or its channel closed, and neither leaves the runtime
// anything to do.
function tellRevision(growthCaller: Caller, revision: number): void {
  growthCaller.call(growthCall, () => ({ revision })).catch(() => {});
}

/**
 * must: a page is given the whole of the store, Secrets as well, and has any of the actions of the app
 * performed on any request, so serve only pages whose user is inside the boundary that the store is in.
 */
export class Runtime {
  readonly #answers: readonly Answer[];
  readonly #growthReceivers = new Set<(revision: number) => void>();
  readonly #store: Store;
  readonly #tasks: Tasks;
  readonly #triggers: readonly Trigger[];

  /**
   * - must: `queryable` was made with a table of the functions of `app`.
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
    // why: a page reads these schemas to show the lists and the actions, which the store need not hold.
    const shownSchemas = [
      ...lists.map(({ rowSchema }) => rowSchema),
      ...actions.flatMap(({ requestSchema, resultSchema, targetSchemas }) => [
        requestSchema,
        resultSchema,
        ...Object.values(targetSchemas).filter((schema) => schema !== undefined),
      ]),
    ];
    const schemaBlobs = new Map<Link<unknown>, Blob>(
      shownSchemas.flatMap(({ blobs }) => blobs.map((blob) => [blob.link, blob])),
    );
    const reader: Reader = { get: async (link) => (await store.get(link)) ?? schemaBlobs.get(link) };
    const snapshotOf = async (revision: number | undefined) =>
      new QueryableSnapshot(queryable, await (revision === undefined ? store.snapshot() : store.snapshotAt(revision)));
    // why: told as each batch is put and not as an action answers, since an action that fails may
    // have written before it did.
    const tasks = new Tasks(queryable, Date.now, (revision) => {
      for (const tell of this.#growthReceivers) tell(revision);
    });
    this.#tasks = tasks;
    this.#answers = [
      answerTo(blobCall, async ({ link: { link } }) => {
        const blob = await reader.get(link);
        return blob === undefined ? {} : { bytes: blob.bytes };
      }),
      // why: a page asks for the file to hand it to another party, so it is refused what is not sent,
      // though the page reads each of those blobs by the call above.
      answerTo(bundleFileCall, async ({ root: { link } }) => {
        const { blobs } = await Closure.readFrom(await (await store.snapshot()).readObject(link));
        return { file: encodeBundle(link, sendableBlobs(blobs.values())) };
      }),
      answerTo(listsCall, async (_, { attach }) => ({ lists: lists.map((list) => attachList(attach, list)) })),
      answerTo(pageCall, async ({ list: name, start, limit, revision }, { attach }) => {
        const list = listsByName.get(name);
        if (list === undefined) throw new Error(`there is no list named ${name}`);
        const { rows, ...rest } = await list.page(await snapshotOf(revision), start, limit);
        return { ...rest, rows: rows.map((row) => attach(row.link, [row])) };
      }),
      answerTo(objectsCall, async ({ schema, start, limit, revision }) => {
        const objects = heldBlobs.rowsOf(new SchemaObject(new TaggedObject(await readBlob(reader, schema.link))));
        return linkPageOf(
          await snapshotOf(revision),
          objects.linkRows(),
          ascending("link"),
          ({ link }) => link,
          start,
          limit,
        );
      }),
      answerTo(schemasCall, async ({ start, limit, revision }) => {
        const rows = heldObjects.objectRows().rowsWhere("schema", new LinkValue(schemaRoot.link));
        return linkPageOf(await snapshotOf(revision), rows, ascending("object"), ({ object }) => object, start, limit);
      }),
      answerTo(sourcesCall, async ({ target, start, limit, revision }) => {
        const rows = heldLinks.rowsWhere("target", target);
        return linkPageOf(await snapshotOf(revision), rows, ascending("source"), ({ source }) => source, start, limit);
      }),
      answerTo(actionsCall, async (_, { attach }) => ({
        actions: actions.map((action) => attachAction(attach, action)),
      })),
      answerTo(performCall, async ({ request }, { attachments, attach }) => {
        const requestObject = new TaggedObject(await readBlob(attachments, request.link));
        const action = actionsByRequestSchema.get(requestObject.type);
        if (action === undefined) throw new Error(`no action takes a request written to ${requestObject.type}`);
        const { result, commits } = await action.perform(
          tasks,
          new DataObject(requestObject, action.requestSchema).data,
        );
        return {
          result: attach(result.link, [result]),
          commits: commits.map((link) => new LinkValue(link)),
        };
      }),
    ];
  }

  serve(channel: Channel): Promise<void> {
    return answerCalls(channel, this.#answers);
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
