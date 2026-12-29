import { encodeBundle } from "@estoc/bundle";
import { type Answer, answerCalls, answerTo, Caller, type Channel, type SharedBlobs } from "@estoc/channel";
import {
  Closure,
  type DataOf,
  type DataWithTargetsOf,
  encodeObject,
  type Link,
  type LinkValue,
  linkOf,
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
  type linkPageSchema,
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
  linkOf: (data: DataOf<S>) => LinkValue,
  start: number,
  limit: number,
): Promise<DataWithTargetsOf<typeof linkPageSchema>> {
  const linkCount = await snapshot.bind(rows).readRootCount();
  const range = indexRangeIn(linkCount, start, limit);
  const pageRows = await snapshot.rowsInOrderOf(rows.orderedBy(order).rowsWithin("index", range.start, range.end));
  return {
    start: range.start,
    linkCount,
    links: await Array.fromAsync(pageRows, (row) => row.readLinkedBlob(linkOf(row.data).link)),
  };
}

const describeList = ({ name, rowSchema, order }: List) =>
  encodeObject(listSchema, {
    name,
    rows: rowSchema,
    order: order.map(({ field, direction }) =>
      encodeObject(orderingFieldSchema, { field, isDescending: direction === "descending" }),
    ),
  });

const describeAction = ({ requestSchema, resultSchema, targetSchemas }: ListedAction) =>
  encodeObject(actionSchema, {
    request: requestSchema,
    result: resultSchema,
    targets: setOf(
      Object.entries(targetSchemas).flatMap(([field, schema]) =>
        schema === undefined ? [] : [encodeObject(actionTargetSchema, { field, schema })],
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
  readonly #store: Store;
  readonly #storeBlobs: SharedBlobs;
  readonly #tasks: Tasks;
  readonly #triggers: readonly Trigger[];

  /**
   * - must: `queryable` was made with a table of the functions of `app`.
   * - must: each root of the store of `queryable`, those from before included, is one that `app` is to take for a
   *   statement recorded here, since its lists and actions do so and nothing checks whose it is.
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
    const tasks = new Tasks(queryable, Date.now);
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
        const root = await parameters.readLinkedObject(parameters.data.root.link);
        const { blobs } = await Closure.readFrom(root);
        return { file: encodeBundle(root.link, sendableBlobs(blobs.values())) };
      }),
      answerTo(listsCall, async () => ({ lists: lists.map((list) => describeList(list)) })),
      answerTo(snapshotCall, async () => ({ revision: (await store.snapshot()).revision })),
      answerTo(pageCall, async ({ data: { revision, list: name, start, limit } }) => {
        const list = listsByName.get(name);
        if (list === undefined) throw new Error(`there is no list named ${name}`);
        const { rows, ...rest } = await list.page(await snapshotAt(revision), start, limit);
        return { ...rest, rows };
      }),
      answerTo(objectsCall, async (parameters) => {
        const { revision, schema, start, limit } = parameters.data;
        const objects = heldBlobs.rowsOf(new SchemaObject(await parameters.readLinkedObject(schema.link)));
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
        actions: actions.map((action) => describeAction(action)),
      })),
      answerTo(performCall, async (parameters) => {
        const requestObject = await parameters.readLinkedObject(parameters.data.request.link);
        const action = actionsByRequestSchema.get(requestObject.type);
        if (action === undefined) throw new Error(`no action takes a request written to ${requestObject.type}`);
        const { result, commits } = await action.perform(tasks, requestObject);
        const held = await store.snapshot();
        // why: one at a time, so that no read goes on once one has failed and this has answered.
        const committedBlobs = await Array.fromAsync(commits, (link) => held.readBlob(link));
        return { result, commits: committedBlobs };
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
    const channelEnd = new AbortController();
    void growthCaller.isToldOfClose.then(() => channelEnd.abort());
    try {
      let head = await this.#store.snapshot();
      for (;;) {
        tellRevision(growthCaller, head.revision);
        head = await this.#store.readHeadOtherThan(await head.readName(), channelEnd.signal);
      }
    } catch {
      // why: a page whose channel is open takes it that it is told what the store holds, so the channel to
      // one that cannot be told closes.
      if (!channelEnd.signal.aborted) channel.close();
    }
    await growthCaller.isToldOfClose;
  }

  async runTriggers(signal: AbortSignal): Promise<void> {
    // why: async, so a trigger that throws before it returns a promise fails its own run and the ones listed
    // after it are started.
    const runs = this.#triggers.map(async (trigger) => {
      await trigger.run(
        {
          reading: async () => {
            signal.throwIfAborted();
            return this.#tasks.reading();
          },
          revisionPast: async (revision) => {
            signal.throwIfAborted();
            let head = await this.#store.snapshot();
            while (head.revision <= revision) head = await this.#store.readHeadOtherThan(await head.readName(), signal);
            return head.revision;
          },
          perform: async (request) => {
            signal.throwIfAborted();
            await trigger.action.perform(this.#tasks, encodeObject(trigger.action.requestSchema, request));
          },
        },
        signal,
      );
    });
    await Promise.all(runs);
  }
}
