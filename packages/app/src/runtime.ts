import { encodeBundle } from "@estoc/bundle";
import { type Answer, answerCalls, answerTo, type Channel, type SharedBlobs } from "@estoc/channel";
import {
  Closure,
  DataObject,
  type DataOf,
  type DataWithTargetsOf,
  digestOf,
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
import type { Snapshot, Store } from "@estoc/store";
import { ActionHost, sendableBlobs } from "@estoc/task";
import type { ListedAction } from "./action.ts";
import type { App } from "./app.ts";
import {
  actionSchema,
  actionsCall,
  actionTargetSchema,
  blobsCall,
  bundleFileCall,
  headOtherThanCall,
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
  writeRootCall,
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

const readNameDigest = async (snapshot: Snapshot) => digestOf(await snapshot.readName());

/**
 * must: a page is given the whole of the store, Secrets as well, has any of the actions of the app performed on any
 * request and writes any root of the schemas that the app lists for a page, so serve only pages whose user is inside
 * the boundary that the store is in.
 */
export class Runtime {
  readonly #answers: readonly Answer[];
  readonly #store: Store;
  readonly #storeBlobs: SharedBlobs;
  readonly #host: ActionHost;
  readonly #triggers: readonly Trigger[];

  private constructor(queryable: Queryable, host: ActionHost, { lists, actions, triggers, pageRootSchemas }: App) {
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
    const pageRootSchemasByLink = new Map<Link<unknown>, SchemaObject>(
      pageRootSchemas.map((schema) => [schema.link, schema]),
    );
    // why: a page reads a blob of the store by a call, so a blob of the store is one that both ends hold.
    this.#storeBlobs = {
      scope: new Scope((link) => store.get(link)),
      isKnownToHold: async (link) => (await store.get(link)) !== undefined,
    };
    const snapshotNamed = async (nameDigest: Uint8Array) => {
      const name = linkOf(nameDigest);
      const snapshot = await store.snapshotNamed(name);
      if (snapshot === undefined) throw new Error(`the store was at no collection named ${name}`);
      return new QueryableSnapshot(queryable, snapshot);
    };
    this.#host = host;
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
      answerTo(snapshotCall, async () => ({ name: await readNameDigest(await store.readHead()) })),
      answerTo(headOtherThanCall, async ({ data: { name } }, channelClose) => ({
        name: await readNameDigest(await store.readHeadOtherThan(linkOf(name), channelClose)),
      })),
      answerTo(pageCall, async ({ data: { snapshot, list: name, start, limit } }) => {
        const list = listsByName.get(name);
        if (list === undefined) throw new Error(`there is no list named ${name}`);
        const { rows, ...rest } = await list.page(await snapshotNamed(snapshot), start, limit);
        return { ...rest, rows };
      }),
      answerTo(objectsCall, async (parameters) => {
        const { snapshot, schema, start, limit } = parameters.data;
        const objects = heldBlobs.rowsOf(new SchemaObject(await parameters.readLinkedObject(schema.link)));
        return linkPageOf(
          await snapshotNamed(snapshot),
          objects.linkRows(),
          ascending("link"),
          ({ link }) => link,
          start,
          limit,
        );
      }),
      answerTo(schemasCall, async ({ data: { snapshot, start, limit } }) => {
        const rows = heldObjects.objectRows().rowsWhere("schema", schemaRoot.link);
        return linkPageOf(
          await snapshotNamed(snapshot),
          rows,
          ascending("object"),
          ({ object }) => object,
          start,
          limit,
        );
      }),
      answerTo(sourcesCall, async ({ data: { snapshot, target, start, limit } }) => {
        const rows = heldLinks.rowsWhere("target", target.link);
        return linkPageOf(
          await snapshotNamed(snapshot),
          rows,
          ascending("source"),
          ({ source }) => source,
          start,
          limit,
        );
      }),
      answerTo(actionsCall, async () => ({
        actions: actions.map((action) => describeAction(action)),
      })),
      answerTo(writeRootCall, async (parameters) => {
        const root = await parameters.readLinkedObject(parameters.data.root.link);
        const schema = pageRootSchemasByLink.get(root.type);
        if (schema === undefined) throw new Error(`a page writes no root written to ${root.type}`);
        await host.write(new DataObject(root, schema));
        return {};
      }),
      answerTo(performCall, async (parameters) => {
        const requestObject = await parameters.readLinkedObject(parameters.data.request.link);
        const action = actionsByRequestSchema.get(requestObject.type);
        if (action === undefined) throw new Error(`no action takes a request written to ${requestObject.type}`);
        const { result, roots } = await host.perform(action, requestObject);
        return { result, commits: roots };
      }),
    ];
  }

  /**
   * - must: each root of the store of `queryable`, those from before included, is one that `app` is to take for a
   *   statement recorded here, since its lists and actions do so and nothing checks whose it is.
   * - must: open one runtime of a store at a time and have nothing else write requests to that store until it is next
   *   opened, as a request that was not written at the host of the runtime is neither answered nor attempted there.
   */
  static async open(queryable: Queryable, app: App): Promise<Runtime> {
    const host = new ActionHost(queryable, Date.now, app.services);
    const runtime = new Runtime(queryable, host, app);
    await host.answerHeldRequests();
    return runtime;
  }

  serve(channel: Channel): Promise<void> {
    return answerCalls(channel, this.#answers, this.#storeBlobs);
  }

  async runTriggers(signal: AbortSignal): Promise<void> {
    // why: async, so a trigger that throws before it returns a promise fails its own run and the ones listed
    // after it are started.
    const runs = this.#triggers.map(async (trigger) => {
      await trigger.run(
        {
          reading: async () => {
            signal.throwIfAborted();
            return this.#host.reading();
          },
          waitForHeadOtherThan: async (name) => {
            await this.#store.readHeadOtherThan(name, signal);
          },
          perform: async (request) => {
            signal.throwIfAborted();
            await this.#host.perform(trigger.action, encodeObject(trigger.action.requestSchema, request));
          },
        },
        signal,
      );
    });
    await Promise.all(runs);
  }
}
