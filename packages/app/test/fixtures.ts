import { type Channel, portChannel } from "@estoc/channel";
import { type EncodedObject, encodeObject, LinkValue, linkOf, rootSchema, type ValueMap } from "@estoc/object";
import { type DataOf, integer, link, optional, schema, string } from "@estoc/schema";
import {
  actionOver,
  type Batch,
  BlobsBackend,
  CollectionQueryable,
  FunctionTable,
  type NamedFunction,
  OutcomesBackend,
  type Task,
} from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { onTestFinished } from "vitest";
import { type App, Client, type List, type ListedAction, Runtime, storeLists, type Trigger } from "../src/index.ts";

export const noteSchema = schema("Note", { text: string(), image: optional(link()) });
export const image = new TextEncoder().encode("not an object");
export const note = encodeObject(noteSchema, { text: "with an image", image: new LinkValue(linkOf(image)) });

export const noteBlobs = [rootSchema.bytes, noteSchema.bytes, image, note.bytes];

export const emptyQueryable = () => new CollectionQueryable(new OutcomesBackend(new BlobsBackend(nodeDatabases())));

export async function queryableOfNote(backend = new BlobsBackend(nodeDatabases())): Promise<CollectionQueryable> {
  const queryable = new CollectionQueryable(new OutcomesBackend(backend));
  await queryable.store.commit({ roots: [note.link], blobs: noteBlobs });
  return queryable;
}

export function queryableWithFailingSnapshots(queryable: CollectionQueryable): {
  queryable: CollectionQueryable;
  failSnapshots(): void;
  mendSnapshots(): void;
} {
  let isFailing = false;
  const { store } = queryable;
  return {
    queryable: {
      store: {
        get: store.get.bind(store),
        commit: store.commit.bind(store),
        closure: store.closure.bind(store),
        snapshot: () => (isFailing ? Promise.reject(new Error("the store gave no snapshot")) : store.snapshot()),
        snapshotAt: store.snapshotAt.bind(store),
      },
      heldCollection: queryable.heldCollection.bind(queryable),
      snapshot: queryable.snapshot.bind(queryable),
      snapshotAt: queryable.snapshotAt.bind(queryable),
    },
    failSnapshots() {
      isFailing = true;
    },
    mendSnapshots() {
      isFailing = false;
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
  triggers: readonly Trigger[] = [],
): App => ({ lists: [...storeLists, ...lists], actions, triggers, functions });

export const queryableOfApp = ({ functions }: App): CollectionQueryable =>
  new CollectionQueryable(new OutcomesBackend(new BlobsBackend(nodeDatabases())), new FunctionTable(functions));

export function clientOf(queryable: CollectionQueryable, app: App = appListing()): Client {
  const [near, far] = channelEnds();
  new Runtime(queryable, app).serve(far);
  return new Client(near);
}
