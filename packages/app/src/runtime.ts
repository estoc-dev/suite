import {
  decodeObject,
  encodeObject,
  isValueMap,
  itself,
  type Link,
  LinkValue,
  linkOf,
  objectFormat,
  type Value,
  type ValueMap,
} from "@estoc/object";
import type { DataOf } from "@estoc/schema";
import { heldObjects, type Store, Tasks, type UniformCollection } from "@estoc/store";
import type { ListedAction } from "./action.ts";
import type { App } from "./app.ts";
import {
  actionSchema,
  actionsCall,
  blobCall,
  type CallKind,
  callSchema,
  type LinkPageData,
  listSchema,
  listsCall,
  objectsCall,
  pageCall,
  performCall,
  replySchema,
  sourcesCall,
} from "./calls.ts";
import type { Channel } from "./channel.ts";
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

type Answer = (parameters: Value) => Promise<ValueMap>;

function answerTo<P extends ValueMap, R extends ValueMap>(
  kind: CallKind<P, R>,
  answer: (parameters: P) => Promise<R>,
): [string, Answer] {
  return [
    kind.name,
    (parameters) => {
      if (!isValueMap(parameters)) throw new Error("the parameters of a call are a map");
      return answer(kind.parameters.validate(parameters));
    },
  ];
}

type Call = DataOf<typeof callSchema>;
type Outcome = { result: ValueMap } | { error: string };

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** why: each call is answered as it is done and not in turn, so a long one holds up none after it. */
function answerCalls(channel: Channel, outcomeOf: (call: Call) => Promise<Outcome>): void {
  channel.receive(
    async (message) => {
      let call: Call;
      try {
        call = decodeObject(message, callSchema).data;
      } catch {
        // why: what is not a call has no id to answer under, so the channel is closed.
        channel.close();
        return;
      }
      channel.send(encodeObject(replySchema, { id: call.id, ...(await outcomeOf(call)) }).bytes);
    },
    () => {},
  );
}

export function refuseCalls(channel: Channel, error: unknown): void {
  answerCalls(channel, async () => ({ error: reasonOf(error) }));
}

/**
 * must: a page is given the whole of the store, Secrets as well, and has any of the actions of the app
 * performed on any request, so serve only pages whose user is inside the boundary that the store is in.
 */
export class Runtime {
  readonly #answers: ReadonlyMap<string, Answer>;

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
    this.#answers = new Map([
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
    ]);
  }

  serve(channel: Channel): void {
    answerCalls(channel, (call) => this.#outcomeOf(call));
  }

  async #outcomeOf({ name, parameters }: Call): Promise<Outcome> {
    try {
      const answer = this.#answers.get(name);
      if (answer === undefined) throw new Error(`there is no call named ${name}`);
      return { result: await answer(parameters) };
    } catch (error) {
      return { error: reasonOf(error) };
    }
  }
}
