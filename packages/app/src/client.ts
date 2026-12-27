import { Caller, type Channel } from "@estoc/channel";
import {
  type Blob,
  DataObject,
  type DataOf,
  decodeBlob,
  digestOf,
  encodeObject,
  type Link,
  Reference,
  readObject,
  SchemaObject,
  Scope,
  scopeHolding,
  setOf,
  type TaggedObject,
} from "@estoc/object";
import type { ActionOutcome } from "@estoc/task";
import { BatchingScope } from "./batching-scope.ts";
import {
  actionSchema,
  actionsCall,
  actionTargetSchema,
  blobsCall,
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

const readSchema = async (reference: Reference<SchemaObject>): Promise<SchemaObject> =>
  new SchemaObject(await readObject(reference));

export class Client {
  /** must: the other end gives, for a blob it gives, each blob that it links to. */
  readonly scope: Scope;
  readonly #caller: Caller;

  constructor(channel: Channel) {
    const linksReadOfStore = new Set<Link<unknown>>();
    const storeScope = new BatchingScope(async (links) => {
      const result = await this.#caller.call(blobsCall, { digests: setOf(Array.from(links, digestOf)) });
      return result.data.blobs.map((bytes) => {
        const blob = decodeBlob(bytes);
        linksReadOfStore.add(blob.link);
        return blob;
      });
    });
    this.scope = new Scope((link) => storeScope.get(link));
    this.#caller = new Caller(channel, {
      // why: the schema of what the call for blobs gives is held here. A store that holds this schema leaves it
      // out of each reply, and the reply to a call for it would otherwise ask for it by one more call, without end.
      scope: this.scope.joinedWith(scopeHolding(blobsCall.result)),
      isKnownToHold: (link) => linksReadOfStore.has(link),
    });
  }

  get(link: Link<unknown>): Promise<Blob | undefined> {
    return this.scope.get(link);
  }

  async readBlob(link: Link<unknown>): Promise<Blob> {
    return new Reference(link, this.scope).read();
  }

  async readObject(link: Link<unknown>): Promise<TaggedObject> {
    return readObject(new Reference(link, this.scope));
  }

  async bundleFileOf(root: TaggedObject): Promise<Uint8Array> {
    return (await this.#caller.call(bundleFileCall, { root: Reference.fromBlob(root) })).data.file;
  }

  async lists(): Promise<ListDescription[]> {
    const result = await this.#caller.call(listsCall, {});
    return Promise.all(
      result.data.lists.map(async (reference) => {
        const list = new DataObject(await readObject(reference), listSchema);
        const [rowSchema, order] = await Promise.all([
          readSchema(list.data.rows),
          Promise.all(
            list.data.order.map(async (field) => new DataObject(await readObject(field), orderingFieldSchema).data),
          ),
        ]);
        return { name: list.data.name, rowSchema, order };
      }),
    );
  }

  async snapshot(): Promise<PagedSnapshot> {
    return this.snapshotAt((await this.#caller.call(snapshotCall, {})).data.revision);
  }

  snapshotAt(revision: number): PagedSnapshot {
    return new RemoteSnapshot(this.#caller, revision);
  }

  async actions(): Promise<ActionDescription[]> {
    const result = await this.#caller.call(actionsCall, {});
    return Promise.all(
      result.data.actions.map(async (reference) => {
        const action = new DataObject(await readObject(reference), actionSchema);
        const [requestSchema, resultSchema, targets] = await Promise.all([
          readSchema(action.data.request),
          readSchema(action.data.result),
          Promise.all(
            action.data.targets.map(async (targetReference) => {
              const target = new DataObject(await readObject(targetReference), actionTargetSchema);
              return { field: target.data.field, schema: await readSchema(target.data.schema) };
            }),
          ),
        ]);
        return { requestSchema, resultSchema, targets };
      }),
    );
  }

  async performEncoded(request: DataObject): Promise<{ result: TaggedObject; commits: Link<unknown>[] }> {
    const result = await this.#caller.call(performCall, { request: Reference.fromBlob(request) });
    return {
      result: await readObject(result.data.result),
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
