import { type Channel, portChannel } from "@estoc/channel";
import { type EncodedObject, encodeObject, LinkValue, linkOf, rootSchema, type ValueMap } from "@estoc/object";
import { type DataOf, integer, link, optional, schema, string } from "@estoc/schema";
import {
  actionOver,
  type Batch,
  FunctionTable,
  type NamedFunction,
  SqliteBackend,
  Store,
  type Task,
} from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { onTestFinished } from "vitest";
import { type App, Client, type List, type ListedAction, Runtime, storeLists } from "../src/index.ts";

export const noteSchema = schema("Note", { text: string(), image: optional(link()) });
export const image = new TextEncoder().encode("not an object");
export const note = encodeObject(noteSchema, { text: "with an image", image: new LinkValue(linkOf(image)) });

export const noteBlobs = [rootSchema.bytes, noteSchema.bytes, image, note.bytes];

export const emptyStore = () => new Store(new SqliteBackend(nodeDatabases()));

export async function storeOfNote(backend = new SqliteBackend(nodeDatabases())): Promise<Store> {
  const store = new Store(backend);
  await store.commit({ roots: [note.link], blobs: noteBlobs });
  return store;
}

export function storeWithFailingSnapshots(store: Store): {
  store: Store;
  failSnapshots(): void;
  failSnapshotsOnceWritten(): void;
  mendSnapshots(): void;
} {
  let isFailing = false;
  let isFailingOnceWritten = false;
  return {
    store: {
      get: store.get.bind(store),
      async commit(batch) {
        await store.commit(batch);
        isFailing ||= isFailingOnceWritten;
      },
      closure: store.closure.bind(store),
      heldCollection: store.heldCollection.bind(store),
      snapshot: () => (isFailing ? Promise.reject(new Error("the store gave no snapshot")) : store.snapshot()),
      snapshotAt: store.snapshotAt.bind(store),
    },
    failSnapshots() {
      isFailing = true;
    },
    failSnapshotsOnceWritten() {
      isFailingOnceWritten = true;
    },
    mendSnapshots() {
      isFailing = false;
      isFailingOnceWritten = false;
    },
  };
}

const taskProposing = (batch: Batch): Task<void> => ({ outcomeAt: async () => ({ output: undefined, batch }) });

export const annotatedSchema = schema("Annotated", { annotation: link() });

export const annotate = actionOver(
  schema("Annotate", { note: link<EncodedObject<DataOf<typeof noteSchema>>>(), text: string() }),
  annotatedSchema,
  async ({ note: annotated, text }, tasks) => {
    const annotation = encodeObject(noteSchema, { text, image: new LinkValue(annotated.link) });
    await tasks.run(taskProposing({ roots: [annotation.link], blobs: [annotation.bytes] }));
    return { annotation: new LinkValue(annotation.link) };
  },
).taking("note", noteSchema);

export const lateNote = encodeObject(noteSchema, { text: "written before it failed" });

export const writeThenFail = actionOver(schema("Write Then Fail", {}), schema("Nothing", {}), async (_, tasks) => {
  await tasks.run(taskProposing({ roots: [lateNote.link], blobs: [lateNote.bytes, ...noteSchema.blobs] }));
  throw new Error("the action failed after it wrote");
});

export const tellTime = actionOver(
  schema("Tell Time", {}),
  schema("Time", { at: integer() }),
  (_, __, { clock }: { readonly clock: () => number }) => ({ at: clock() }),
);

export function channelEnds(): [Channel, Channel] {
  const { port1, port2 } = new MessageChannel();
  onTestFinished(() => port1.close());
  return [portChannel(port1), portChannel(port2)];
}

export const appListing = (
  lists: readonly List[] = [],
  actions: readonly ListedAction[] = [],
  functions: readonly NamedFunction<ValueMap>[] = [],
): App => ({ lists: [...storeLists, ...lists], actions, functions });

export const storeOfApp = ({ functions }: App): Store =>
  new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(functions));

export function clientOf(store: Store, app: App = appListing()): Client {
  const [near, far] = channelEnds();
  new Runtime(store, app).serve(far);
  return new Client(near);
}
