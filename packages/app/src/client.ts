import { Caller, type CallKind, type Channel } from "@estoc/channel";
import {
  decodeObject,
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  linkOf,
  type Reader,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import type { ActionOutcome } from "@estoc/task";
import {
  type ActionData,
  actionSchema,
  actionsCall,
  blobCall,
  bundleFileCall,
  type LinkPageData,
  type ListData,
  listSchema,
  listsCall,
  objectsCall,
  type Page,
  pageCall,
  performCall,
  sourcesCall,
} from "./calls.ts";
import type { List } from "./list.ts";

export interface LinkPage {
  readonly start: number;
  readonly linkCount: number;
  readonly blobCount: number;
  readonly links: readonly Link<unknown>[];
}

export interface RowPage<F extends ValueMap> {
  readonly start: number;
  readonly rowCount: number;
  readonly blobCount: number;
  readonly rows: readonly EncodedObject<F>[];
}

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

  async get(link: Link<unknown>): Promise<Uint8Array | undefined> {
    const { bytes } = await this.#call(blobCall, { link: new LinkValue(link) });
    if (bytes !== undefined && linkOf(bytes) !== link) throw new Error(`the blob given for ${link} is another blob`);
    return bytes;
  }

  async bundleFileOf(root: Link<unknown>): Promise<Uint8Array> {
    return (await this.#call(bundleFileCall, { root: new LinkValue(root) })).file;
  }

  async lists(): Promise<EncodedObject<ListData>[]> {
    const { lists } = await this.#call(listsCall, {});
    return lists.map((bytes) => decodeObject(bytes, listSchema));
  }

  page(list: string, start: number, limit?: number, blobCount?: number): Promise<Page> {
    return this.#call(pageCall, {
      list,
      start,
      ...(limit !== undefined && { limit }),
      ...(blobCount !== undefined && { blobCount }),
    });
  }

  async rowsOf<F extends ValueMap>(
    list: List<F>,
    start: number,
    limit?: number,
    blobCount?: number,
  ): Promise<RowPage<F>> {
    const { rows, ...counts } = await this.page(list.name, start, limit, blobCount);
    return { ...counts, rows: rows.map((bytes) => decodeObject(bytes, list.rowSchema)) };
  }

  async objectsOf(schema: Link<Schema>, start: number, limit: number, blobCount?: number): Promise<LinkPage> {
    const span = spanOf(start, limit, blobCount);
    return linkPageOf(await this.#call(objectsCall, { schema: new LinkValue(schema), ...span }));
  }

  async sourcesOf(target: Link<unknown>, start: number, limit: number, blobCount?: number): Promise<LinkPage> {
    const span = spanOf(start, limit, blobCount);
    return linkPageOf(await this.#call(sourcesCall, { target: new LinkValue(target), ...span }));
  }

  async actions(): Promise<EncodedObject<ActionData>[]> {
    const { actions } = await this.#call(actionsCall, {});
    return actions.map((bytes) => decodeObject(bytes, actionSchema));
  }

  async performEncoded(request: Uint8Array): Promise<{ result: Uint8Array; commits: Link<unknown>[] }> {
    const { result, commits } = await this.#call(performCall, { request });
    return { result, commits: commits.map(({ link }) => link) };
  }

  async perform<Q extends ValueMap, R extends ValueMap>(
    action: { readonly requestSchema: Schema<Q>; readonly resultSchema: Schema<R> },
    request: NoInfer<Q>,
  ): Promise<ActionOutcome<R>> {
    const { result, commits } = await this.performEncoded(encodeObject(action.requestSchema, request).bytes);
    return { result: decodeObject(result, action.resultSchema), commits };
  }
}
