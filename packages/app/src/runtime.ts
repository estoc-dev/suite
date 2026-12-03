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

interface ToldPage {
  readonly growthCaller: Caller;
  readonly channel: Channel;
}

/**
 * must: a page is given the whole of the store, Secrets as well, and has any of the actions of the app
 * performed on any request, so serve only pages whose user is inside the boundary that the store is in.
 */
export class Runtime {
  readonly #answers: readonly Answer[];
  readonly #toldPages = new Set<ToldPage>();
  readonly #tellBlobCount: (pages: readonly ToldPage[]) => void;

  /** must: `store` was made with a table of the functions of `app`. */
  constructor(store: Store, { lists, actions }: App) {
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
    const tasks = new Tasks(store, Date.now);
    this.#tellBlobCount = (pages) => {
      store.snapshot().then(
        ({ blobCount }) => {
          // why: a call fails where the page refuses it or its channel closed, and neither leaves the
          // runtime anything to do.
          for (const { growthCaller } of pages) growthCaller.call(growthCall, { blobCount }).catch(() => {});
        },
        () => {
          // why: a page whose channel is open takes it that it was told of each growth, so the channel
          // to one that cannot be told of this one closes.
          for (const { channel } of pages) channel.close();
        },
      );
    };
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
        try {
          const { result, commits } = await action.perform(tasks, data);
          return { result: result.bytes, commits: commits.map((link) => new LinkValue(link)) };
        } finally {
          // why: an action that fails may have written before it did, and its commits are not given then,
          // so the pages are told how many blobs the store holds after each, whatever came of it.
          this.#tellBlobCount([...this.#toldPages]);
        }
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
    const page = { growthCaller: new Caller(channel), channel };
    this.#toldPages.add(page);
    this.#tellBlobCount([page]);
    await page.growthCaller.isToldOfClose;
    this.#toldPages.delete(page);
  }
}
