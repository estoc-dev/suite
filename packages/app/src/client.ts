import { Caller, type CallKind, type Channel } from "@estoc/channel";
import {
  Bytes,
  encodeObject,
  type Link,
  LinkValue,
  type Reader,
  readBlob,
  readObject,
  type SchemaObject,
  TypedObject,
  type ValueMap,
} from "@estoc/object";
import type { ActionOutcome } from "@estoc/task";
import {
  type ActionData,
  type ActionTargetData,
  actionSchema,
  actionsCall,
  actionTargetSchema,
  blobCall,
  bundleFileCall,
  type LinkPageData,
  type ListData,
  listSchema,
  listsCall,
  type OrderingFieldData,
  objectsCall,
  orderingFieldSchema,
  pageCall,
  performCall,
  schemasCall,
  sourcesCall,
} from "./calls.ts";
import type { List, RowPage } from "./list.ts";

export interface LinkPage {
  readonly start: number;
  readonly linkCount: number;
  readonly blobCount: number;
  readonly links: readonly Link<unknown>[];
}

export interface Page extends Omit<RowPage, "rows"> {
  readonly rows: readonly Bytes<never>[];
}

export interface ListDescription extends Omit<ListData, "order"> {
  readonly order: readonly OrderingFieldData[];
}

export interface ActionDescription extends Omit<ActionData, "targets"> {
  readonly targets: readonly ActionTargetData[];
}

const readData = <F extends ValueMap>(
  reader: Reader,
  links: readonly LinkValue<TypedObject<F>>[],
  schema: SchemaObject<F>,
): Promise<F[]> => Promise.all(links.map(async ({ link }) => (await readObject(reader, link, schema)).data));

const linkPageOf = ({ links, ...counts }: LinkPageData): LinkPage => ({
  ...counts,
  links: links.map(({ link }) => link),
});

const spanOf = (start: number, limit: number, blobCount: number | undefined) => ({
  start,
  limit,
  ...(blobCount !== undefined && { blobCount }),
});

export class Client implements Reader {
  readonly #caller: Caller;

  constructor(channel: Channel) {
    this.#caller = new Caller(channel);
  }

  async #call<P extends ValueMap, R extends ValueMap>(kind: CallKind<P, R>, parameters: NoInfer<P>): Promise<R> {
    return (await this.#caller.call(kind, () => parameters)).result;
  }

  async get(link: Link<unknown>): Promise<Bytes<unknown> | undefined> {
    const { bytes } = await this.#call(blobCall, { link: new LinkValue(link) });
    return bytes && new Bytes(bytes);
  }

  async bundleFileOf(root: Link<unknown>): Promise<Uint8Array> {
    return (await this.#call(bundleFileCall, { root: new LinkValue(root) })).file;
  }

  async lists(): Promise<ListDescription[]> {
    const { result, attachments } = await this.#caller.call(listsCall, () => ({}));
    const lists = await readData(attachments, result.lists, listSchema);
    return Promise.all(
      lists.map(async (list) => ({ ...list, order: await readData(attachments, list.order, orderingFieldSchema) })),
    );
  }

  async page(list: string, start: number, limit?: number, blobCount?: number): Promise<Page> {
    const { result, attachments } = await this.#caller.call(pageCall, () => ({
      list,
      start,
      ...(limit !== undefined && { limit }),
      ...(blobCount !== undefined && { blobCount }),
    }));
    return { ...result, rows: await Promise.all(result.rows.map(({ link }) => readBlob(attachments, link))) };
  }

  async rowsOf<F extends ValueMap>(
    list: List<F>,
    start: number,
    limit?: number,
    blobCount?: number,
  ): Promise<RowPage<F>> {
    const { rows, ...counts } = await this.page(list.name, start, limit, blobCount);
    return { ...counts, rows: rows.map((row) => new TypedObject(row, list.rowSchema)) };
  }

  async objectsOf(schema: Link<SchemaObject>, start: number, limit: number, blobCount?: number): Promise<LinkPage> {
    const span = spanOf(start, limit, blobCount);
    return linkPageOf(await this.#call(objectsCall, { schema: new LinkValue(schema), ...span }));
  }

  async schemas(start: number, limit: number, blobCount?: number): Promise<LinkPage> {
    return linkPageOf(await this.#call(schemasCall, spanOf(start, limit, blobCount)));
  }

  async sourcesOf(target: Link<unknown>, start: number, limit: number, blobCount?: number): Promise<LinkPage> {
    const span = spanOf(start, limit, blobCount);
    return linkPageOf(await this.#call(sourcesCall, { target: new LinkValue(target), ...span }));
  }

  async actions(): Promise<ActionDescription[]> {
    const { result, attachments } = await this.#caller.call(actionsCall, () => ({}));
    const actions = await readData(attachments, result.actions, actionSchema);
    return Promise.all(
      actions.map(async (action) => ({
        ...action,
        targets: await readData(attachments, action.targets, actionTargetSchema),
      })),
    );
  }

  async performEncoded(request: Bytes<TypedObject>): Promise<{ result: Bytes<never>; commits: Link<unknown>[] }> {
    const { result, attachments } = await this.#caller.call(performCall, (attach) => ({
      request: attach(request.link, [request]),
    }));
    return {
      result: await readBlob(attachments, result.result.link),
      commits: result.commits.map(({ link }) => link),
    };
  }

  async perform<Q extends ValueMap, R extends ValueMap>(
    action: { readonly requestSchema: SchemaObject<Q>; readonly resultSchema: SchemaObject<R> },
    request: NoInfer<Q>,
  ): Promise<ActionOutcome<R>> {
    const { result, commits } = await this.performEncoded(encodeObject(action.requestSchema, request));
    return { result: new TypedObject(result, action.resultSchema), commits };
  }
}
