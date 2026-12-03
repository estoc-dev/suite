import {
  decodeObject,
  type EncodedObject,
  encodeObject,
  isValueMap,
  type Link,
  LinkValue,
  linkOf,
  type Reader,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import type { DataOf } from "@estoc/schema";
import type { ActionOutcome } from "@estoc/store";
import {
  type ActionData,
  actionSchema,
  actionsCall,
  blobCall,
  type CallKind,
  callSchema,
  type LinkPageData,
  type ListData,
  listSchema,
  listsCall,
  objectsCall,
  type Page,
  pageCall,
  performCall,
  replySchema,
  sourcesCall,
} from "./calls.ts";
import type { Channel } from "./channel.ts";
import type { List } from "./list.ts";

type Reply = DataOf<typeof replySchema>;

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
  readonly #channel: Channel;
  readonly #waitingCalls = new Map<number, { resolve(reply: Reply): void; reject(error: Error): void }>();
  #lastId = 0;
  #isClosed = false;

  constructor(channel: Channel) {
    this.#channel = channel;
    channel.receive(
      (message) => {
        const reply = decodeObject(message, replySchema).data;
        this.#waitingCalls.get(reply.id)?.resolve(reply);
        this.#waitingCalls.delete(reply.id);
      },
      () => {
        this.#isClosed = true;
        for (const { reject } of this.#waitingCalls.values()) reject(new Error("the channel closed before the reply"));
        this.#waitingCalls.clear();
      },
    );
  }

  async get(link: Link<unknown>): Promise<Uint8Array | undefined> {
    const { bytes } = await this.#call(blobCall, { link: new LinkValue(link) });
    if (bytes !== undefined && linkOf(bytes) !== link) throw new Error(`the blob given for ${link} is another blob`);
    return bytes;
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

  async #call<P extends ValueMap, R extends ValueMap>(kind: CallKind<P, R>, parameters: P): Promise<R> {
    if (this.#isClosed) throw new Error("the channel is closed");
    this.#lastId += 1;
    const id = this.#lastId;
    const call = encodeObject(callSchema, { id, name: kind.name, parameters }).bytes;
    const { result, error } = await new Promise<Reply>((resolve, reject) => {
      this.#waitingCalls.set(id, { resolve, reject });
      this.#channel.send(call);
    });
    if (error !== undefined) throw new Error(error);
    if (result === undefined || !isValueMap(result)) throw new Error("the reply holds neither a result nor an error");
    return kind.result.validate(result);
  }
}
