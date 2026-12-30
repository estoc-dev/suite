import { type Channel, portChannel } from "@estoc/channel";
import {
  type Blob,
  DataObject,
  decodeBlob,
  encodeObject,
  type Link,
  type SchemaObject,
  schemaRoot,
} from "@estoc/object";
import { FunctionTable, type NamedFunction, type Queryable } from "@estoc/query";
import { integer, link, optional, schema, string } from "@estoc/schema";
import { type Batch, BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { actionOver, type Task, unboundActionOver } from "@estoc/task";
import { onTestFinished } from "vitest";
import {
  type App,
  Client,
  type List,
  type ListedAction,
  type PagedSnapshot,
  Runtime,
  storeLists,
  type Trigger,
} from "../src/index.ts";

export const noteSchema = schema("Note", { text: string(), image: optional(link()) });
export const image = decodeBlob(new TextEncoder().encode("not an object"));
export const note = encodeObject(noteSchema, { text: "with an image", image });

export const noteBlobs: readonly Blob[] = [schemaRoot, noteSchema, image, note];

export const emptyQueryable = (backend = new BlobsBackend(nodeMemoryDatabase())) =>
  new TableQueryable(new Store(backend), nodeMemoryDatabase());

export async function queryableOfNote(backend = new BlobsBackend(nodeMemoryDatabase())): Promise<Queryable> {
  const queryable = new TableQueryable(new Store(backend), nodeMemoryDatabase());
  await queryable.store.commit({ roots: [note] });
  return queryable;
}

export async function queryableOfNoteWithHeadWaitStart(): Promise<{
  queryable: Queryable;
  headWaitStart: Promise<void>;
}> {
  const headWaitStart = Promise.withResolvers<void>();
  const store = new (class extends Store {
    override readHeadOtherThan(name: Link<unknown>, signal: AbortSignal) {
      headWaitStart.resolve();
      return super.readHeadOtherThan(name, signal);
    }
  })(new BlobsBackend(nodeMemoryDatabase()));
  await store.commit({ roots: [note] });
  return { queryable: new TableQueryable(store, nodeMemoryDatabase()), headWaitStart: headWaitStart.promise };
}

export const readHeadName = async ({ store }: Queryable): Promise<Link<unknown>> => (await store.snapshot()).readName();

export function backendWithFailingRevisions(): {
  backend: BlobsBackend;
  failRevisions(): void;
  mendRevisions(): void;
} {
  let isFailing = false;
  return {
    backend: new (class extends BlobsBackend {
      override revision() {
        return isFailing ? Promise.reject(new Error("the blobs gave no revision")) : super.revision();
      }
    })(nodeMemoryDatabase()),
    failRevisions() {
      isFailing = true;
    },
    mendRevisions() {
      isFailing = false;
    },
  };
}

/**
 * why: of the reads of the links that it is told, the first fails and each other does not end, so that a read
 * begun with the one that fails is still unfinished whenever it is counted.
 */
export function backendFailingFirstRead(): {
  backend: BlobsBackend;
  failFirstReadAmong(links: Iterable<Link<unknown>>): void;
  unfinishedReadCount(): number;
} {
  let failingLinks: ReadonlySet<Link<unknown>> = new Set();
  let hasFailed = false;
  let unfinishedReadCount = 0;
  return {
    backend: new (class extends BlobsBackend {
      override async get(link: Link<unknown>) {
        if (!failingLinks.has(link)) return super.get(link);
        if (!hasFailed) {
          hasFailed = true;
          throw new Error("the store failed to read");
        }
        unfinishedReadCount += 1;
        return new Promise<never>(() => {});
      }
    })(nodeMemoryDatabase()),
    failFirstReadAmong(links) {
      failingLinks = new Set(links);
    },
    unfinishedReadCount: () => unfinishedReadCount,
  };
}

const taskProposing = (batch: Batch): Task<void> => ({ outcomeAt: async () => ({ output: undefined, batch }) });

export const annotatedSchema = schema("Annotated", { annotation: link() });

export const annotate = actionOver(
  schema("Annotate", { note: link<DataObject<typeof noteSchema>>(), text: string() }),
  annotatedSchema,
  async ({ note: annotated, text }, tasks) => {
    const annotatedNote = await (await tasks.reading()).readObject(annotated.link);
    const annotation = encodeObject(noteSchema, { text, image: annotatedNote });
    await tasks.run(taskProposing({ roots: [annotation] }));
    return { annotation };
  },
).taking("note", noteSchema);

export const lateNote = encodeObject(noteSchema, { text: "written before it failed" });

export const writeThenFail = actionOver(schema("Write Then Fail", {}), schema("Nothing", {}), async (_, tasks) => {
  await tasks.run(taskProposing({ roots: [lateNote] }));
  throw new Error("the action failed after it wrote");
});

export const tellTime = unboundActionOver(
  schema("Tell Time", {}),
  schema("Time", { at: integer() }),
  (_, __, { clock }: { readonly clock: () => number }) => ({ at: clock() }),
);

export function channelEnds(): [Channel, Channel] {
  const { port1, port2 } = new MessageChannel();
  const near = portChannel(port1);
  onTestFinished(() => near.close());
  return [near, portChannel(port2)];
}

export const appListing = (
  lists: readonly List[] = [],
  actions: readonly ListedAction[] = [],
  functions: readonly NamedFunction<SchemaObject>[] = [],
  triggers: readonly Trigger[] = [],
): App => ({ lists: [...storeLists, ...lists], actions, triggers, functions });

export const queryableOfApp = ({ functions }: App): Queryable =>
  new TableQueryable(
    new Store(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(functions),
  );

export function clientOf(queryable: Queryable, app: App = appListing()): Client {
  const [near, far] = channelEnds();
  new Runtime(queryable, app).serve(far);
  return new Client(near);
}

export const snapshotOf = (queryable: Queryable, app?: App): Promise<PagedSnapshot> =>
  clientOf(queryable, app).snapshot();

export async function readStoreObject<S extends SchemaObject>(
  client: Client,
  link: Link<unknown>,
  schema: S,
): Promise<DataObject<S>> {
  return new DataObject(await client.readObject(link), schema);
}
