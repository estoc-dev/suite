import { Caller, type Channel } from "@estoc/channel";
import {
  type Blob,
  type BlobAt,
  DataObject,
  type DataWithTargetsOf,
  decodeBlob,
  digestOf,
  encodeObject,
  type Link,
  type LinkValue,
  linkOf,
  readBlob,
  readObject,
  SchemaObject,
  Scope,
  scopeHolding,
  setOf,
  type TaggedObject,
} from "@estoc/object";
import { BatchingScope } from "./batching-scope.ts";
import {
  actionSchema,
  actionsCall,
  actionTargetSchema,
  blobsCall,
  bundleFileCall,
  headOtherThanCall,
  listSchema,
  listsCall,
  type OrderingFieldData,
  orderingFieldSchema,
  performCall,
  snapshotCall,
  writeRootCall,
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

const readSchemaAt = async (object: TaggedObject, { link }: LinkValue<SchemaObject>): Promise<SchemaObject> =>
  new SchemaObject(await object.readLinkedObject(link));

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

  async readBlob<T>(link: Link<T>): Promise<BlobAt<T>> {
    return readBlob(link, this.scope);
  }

  async readObject(link: Link<unknown>): Promise<TaggedObject> {
    return readObject(link, this.scope);
  }

  async bundleFileOf(root: TaggedObject): Promise<Uint8Array> {
    return (await this.#caller.call(bundleFileCall, { root })).data.file;
  }

  async lists(): Promise<ListDescription[]> {
    const result = await this.#caller.call(listsCall, {});
    return Promise.all(
      result.data.lists.map(async ({ link }) => {
        const list = new DataObject(await result.readLinkedObject(link), listSchema);
        const [rowSchema, order] = await Promise.all([
          readSchemaAt(list, list.data.rows),
          Promise.all(
            list.data.order.map(
              async (field) => new DataObject(await list.readLinkedObject(field.link), orderingFieldSchema).data,
            ),
          ),
        ]);
        return { name: list.data.name, rowSchema, order };
      }),
    );
  }

  async snapshot(): Promise<PagedSnapshot> {
    return this.snapshotNamed(linkOf((await this.#caller.call(snapshotCall, {})).data.name));
  }

  async readHeadOtherThan(name: Link<unknown>): Promise<PagedSnapshot> {
    const result = await this.#caller.call(headOtherThanCall, { name: digestOf(name) });
    return this.snapshotNamed(linkOf(result.data.name));
  }

  snapshotNamed(name: Link<unknown>): PagedSnapshot {
    return new RemoteSnapshot(this.#caller, name);
  }

  async actions(): Promise<ActionDescription[]> {
    const result = await this.#caller.call(actionsCall, {});
    return Promise.all(
      result.data.actions.map(async ({ link }) => {
        const action = new DataObject(await result.readLinkedObject(link), actionSchema);
        const [requestSchema, resultSchema, targets] = await Promise.all([
          readSchemaAt(action, action.data.request),
          readSchemaAt(action, action.data.result),
          Promise.all(
            action.data.targets.map(async (targetLink) => {
              const target = new DataObject(await action.readLinkedObject(targetLink.link), actionTargetSchema);
              return { field: target.data.field, schema: await readSchemaAt(target, target.data.schema) };
            }),
          ),
        ]);
        return { requestSchema, resultSchema, targets };
      }),
    );
  }

  /**
   * must: tell what came of a request that is written here from a snapshot taken afterwards. This ends once the outcome
   * of what the request asks for is committed, so show what is under way from the snapshots taken meanwhile.
   */
  async writeRoot(root: DataObject): Promise<void> {
    await this.#caller.call(writeRootCall, { root });
  }

  async performEncoded(request: DataObject): Promise<{ result: TaggedObject; commits: Link<unknown>[] }> {
    const result = await this.#caller.call(performCall, { request });
    return {
      result: await result.readLinkedObject(result.data.result.link),
      commits: result.data.commits.map(({ link }) => link),
    };
  }

  async perform<Q extends SchemaObject, R extends SchemaObject>(
    action: { readonly requestSchema: Q; readonly resultSchema: R },
    request: NoInfer<DataWithTargetsOf<Q>>,
  ): Promise<{ result: DataObject<R>; commits: Link<unknown>[] }> {
    const { result, commits } = await this.performEncoded(encodeObject(action.requestSchema, request));
    return { result: new DataObject(result, action.resultSchema), commits };
  }
}
