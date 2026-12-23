import { Caller, type Channel, type SharedBlobs } from "@estoc/channel";
import {
  Blob,
  DataObject,
  type DataOf,
  digestOf,
  encodeObject,
  type Link,
  type Reader,
  Reference,
  readObject,
  SchemaObject,
  type TaggedObject,
} from "@estoc/object";
import type { ActionOutcome } from "@estoc/task";
import {
  actionSchema,
  actionsCall,
  actionTargetSchema,
  blobCall,
  bundleFileCall,
  listSchema,
  listsCall,
  type OrderingFieldData,
  orderingFieldSchema,
  performCall,
  snapshotCall,
} from "./calls.ts";
import { type PagedSnapshot, RemoteSnapshot } from "./paged-snapshot.ts";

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

const readSchema = async (reference: Reference<SchemaObject>, scope: Reader): Promise<SchemaObject> =>
  new SchemaObject(await readObject(reference, scope));

export class Client implements Reader {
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

  get(link: Link<unknown>): Promise<Blob | undefined> {
    return this.#storeBlobs.get(link);
  }

  async readBlob(link: Link<unknown>): Promise<Blob> {
    return new Reference(link).read(this);
  }

  async readObject(link: Link<unknown>): Promise<TaggedObject> {
    return readObject(new Reference(link), this);
  }

  async bundleFileOf(root: TaggedObject): Promise<Uint8Array> {
    return (await this.#caller.call(bundleFileCall, { root: Reference.fromBlob(root) })).data.file;
  }

  async lists(): Promise<ListDescription[]> {
    const result = await this.#caller.call(listsCall, {});
    return Promise.all(
      result.data.lists.map(async (reference) => {
        const list = new DataObject(await readObject(reference, this), listSchema);
        const order = list.data.order.map(
          async (field) => new DataObject(await readObject(field, this), orderingFieldSchema).data,
        );
        return {
          name: list.data.name,
          rowSchema: await readSchema(list.data.rows, this),
          order: await Promise.all(order),
        };
      }),
    );
  }

  async snapshot(): Promise<PagedSnapshot> {
    return this.snapshotAt((await this.#caller.call(snapshotCall, {})).data.revision);
  }

  snapshotAt(revision: number): PagedSnapshot {
    return new RemoteSnapshot(this.#caller, this, revision);
  }

  async actions(): Promise<ActionDescription[]> {
    const result = await this.#caller.call(actionsCall, {});
    return Promise.all(
      result.data.actions.map(async (reference) => {
        const action = new DataObject(await readObject(reference, this), actionSchema);
        const targets = action.data.targets.map(async (targetReference) => {
          const target = new DataObject(await readObject(targetReference, this), actionTargetSchema);
          return { field: target.data.field, schema: await readSchema(target.data.schema, this) };
        });
        return {
          requestSchema: await readSchema(action.data.request, this),
          resultSchema: await readSchema(action.data.result, this),
          targets: await Promise.all(targets),
        };
      }),
    );
  }

  async performEncoded(request: DataObject): Promise<{ result: TaggedObject; commits: Link<unknown>[] }> {
    const result = await this.#caller.call(performCall, { request: Reference.fromBlob(request) });
    return {
      result: await readObject(result.data.result, this),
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
