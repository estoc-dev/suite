import { Caller, type Channel, type SharedBlobs } from "@estoc/channel";
import {
  Blob,
  DataObject,
  type DataOf,
  decodedObjectOf,
  digestOf,
  encodeObject,
  type Link,
  LinkValue,
  readBlob,
  readObject,
  SchemaObject,
  TaggedObject,
} from "@estoc/object";
import type { ActionOutcome } from "@estoc/task";
import {
  actionSchema,
  actionsCall,
  actionTargetSchema,
  blobCall,
  bundleFileCall,
  type LinkPageData,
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
  readonly revision: number;
  readonly links: readonly Link<unknown>[];
}

export interface Page extends Omit<RowPage, "rows"> {
  readonly rows: readonly TaggedObject[];
}

export interface ListDescription {
  readonly name: string;
  readonly rowSchema: SchemaObject;
  readonly order: readonly OrderingFieldData[];
}

export interface ActionDescription {
  readonly requestSchema: SchemaObject;
  readonly resultSchema: SchemaObject;
  readonly targets: readonly { readonly field: string; readonly schema: SchemaObject }[];
}

const readSchema = async (source: TaggedObject, { link }: LinkValue<SchemaObject>): Promise<SchemaObject> =>
  new SchemaObject(await readObject(source, link));

const linkPageOf = ({ links, ...rest }: LinkPageData): LinkPage => ({
  ...rest,
  links: links.map(({ link }) => link),
});

const spanOf = (start: number, limit: number, revision: number | undefined) => ({
  start,
  limit,
  ...(revision !== undefined && { revision }),
});

export class Client {
  readonly #caller: Caller;
  readonly #storeBlobs: SharedBlobs;

  constructor(channel: Channel) {
    const linksReadOfStore = new Set<Link<unknown>>();
    this.#storeBlobs = {
      get: async (link) => {
        const { bytes } = (await this.#caller.call(blobCall, { digest: digestOf(link) })).data;
        if (bytes === undefined) return undefined;
        const blob = new Blob(bytes);
        linksReadOfStore.add(blob.link);
        return blob;
      },
      isKnownToHold: (link) => linksReadOfStore.has(link),
    };
    this.#caller = new Caller(channel, this.#storeBlobs);
  }

  async readBlob(link: Link<unknown>): Promise<Blob> {
    const blob = await readBlob(this.#storeBlobs, link);
    const object = decodedObjectOf(blob);
    return object === undefined ? blob : new TaggedObject(object, this.#storeBlobs);
  }

  async readObject(link: Link<unknown>): Promise<TaggedObject> {
    return new TaggedObject(await readBlob(this.#storeBlobs, link), this.#storeBlobs);
  }

  async bundleFileOf(root: TaggedObject): Promise<Uint8Array> {
    return (await this.#caller.call(bundleFileCall, { root: new LinkValue(root) })).data.file;
  }

  async lists(): Promise<ListDescription[]> {
    const result = await this.#caller.call(listsCall, {});
    return Promise.all(
      result.data.lists.map(async ({ link }) => {
        const list = await readObject(result, link, listSchema);
        const order = list.data.order.map(
          async (field) => (await readObject(list, field.link, orderingFieldSchema)).data,
        );
        return {
          name: list.data.name,
          rowSchema: await readSchema(list, list.data.rows),
          order: await Promise.all(order),
        };
      }),
    );
  }

  async page(list: string, start: number, limit?: number, revision?: number): Promise<Page> {
    const result = await this.#caller.call(pageCall, {
      list,
      start,
      ...(limit !== undefined && { limit }),
      ...(revision !== undefined && { revision }),
    });
    const { rows, ...rest } = result.data;
    return { ...rest, rows: await Promise.all(rows.map(({ link }) => readObject(result, link))) };
  }

  async rowsOf<F extends SchemaObject>(
    list: List<F>,
    start: number,
    limit?: number,
    revision?: number,
  ): Promise<RowPage<F>> {
    const { rows, ...rest } = await this.page(list.name, start, limit, revision);
    return { ...rest, rows: rows.map((row) => new DataObject(row, list.rowSchema)) };
  }

  async objectsOf(schema: SchemaObject, start: number, limit: number, revision?: number): Promise<LinkPage> {
    const span = spanOf(start, limit, revision);
    return linkPageOf((await this.#caller.call(objectsCall, { schema: new LinkValue(schema), ...span })).data);
  }

  async schemas(start: number, limit: number, revision?: number): Promise<LinkPage> {
    return linkPageOf((await this.#caller.call(schemasCall, spanOf(start, limit, revision))).data);
  }

  async sourcesOf(target: Blob, start: number, limit: number, revision?: number): Promise<LinkPage> {
    const span = spanOf(start, limit, revision);
    return linkPageOf((await this.#caller.call(sourcesCall, { target: new LinkValue(target), ...span })).data);
  }

  async actions(): Promise<ActionDescription[]> {
    const result = await this.#caller.call(actionsCall, {});
    return Promise.all(
      result.data.actions.map(async ({ link }) => {
        const action = await readObject(result, link, actionSchema);
        const targets = action.data.targets.map(async (targetLink) => {
          const target = await readObject(action, targetLink.link, actionTargetSchema);
          return { field: target.data.field, schema: await readSchema(target, target.data.schema) };
        });
        return {
          requestSchema: await readSchema(action, action.data.request),
          resultSchema: await readSchema(action, action.data.result),
          targets: await Promise.all(targets),
        };
      }),
    );
  }

  async performEncoded(request: DataObject): Promise<{ result: TaggedObject; commits: Link<unknown>[] }> {
    const result = await this.#caller.call(performCall, { request: new LinkValue(request) });
    return {
      result: await readObject(result, result.data.result.link),
      commits: result.data.commits.map(({ link }) => link),
    };
  }

  async perform<Q extends SchemaObject, R extends SchemaObject>(
    action: { readonly requestSchema: Q; readonly resultSchema: R },
    request: NoInfer<DataOf<Q>>,
  ): Promise<ActionOutcome<R>> {
    const { result, commits } = await this.performEncoded(encodeObject(action.requestSchema, request));
    return { result: new DataObject(result, action.resultSchema), commits };
  }
}
