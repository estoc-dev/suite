import { type Channel, portChannel } from "@estoc/channel";
import { Bytes, type EncodedObject, encodeObject, LinkValue, rootSchema, type ValueMap } from "@estoc/object";
import { FunctionTable, type NamedFunction, type Queryable } from "@estoc/query";
import { type DataOf, integer, link, optional, schema, string } from "@estoc/schema";
import { type Batch, BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table";
import { actionOver, type Task } from "@estoc/task";
import { onTestFinished } from "vitest";
import { type App, Client, type List, type ListedAction, Runtime, storeLists, type Trigger } from "../src/index.ts";

export const noteSchema = schema("Note", { text: string(), image: optional(link()) });
export const image = new Bytes(new TextEncoder().encode("not an object"));
export const note = encodeObject(noteSchema, { text: "with an image", image: new LinkValue(image.link) });

export const noteBlobs: readonly Bytes<unknown>[] = [rootSchema, noteSchema, image, note];

export const emptyQueryable = () => new TableQueryable(new Store(new BlobsBackend(nodeDatabase())));

export async function queryableOfNote(backend = new BlobsBackend(nodeDatabase())): Promise<Queryable> {
  const queryable = new TableQueryable(new Store(backend));
  await queryable.store.commit({ roots: [note.link], blobs: noteBlobs });
  return queryable;
}

export function backendWithFailingBlobCounts(): {
  backend: BlobsBackend;
  failBlobCounts(): void;
  mendBlobCounts(): void;
} {
  let isFailing = false;
  return {
    backend: new (class extends BlobsBackend {
      override blobCount() {
        return isFailing ? Promise.reject(new Error("the blobs gave no count")) : super.blobCount();
      }
    })(nodeDatabase()),
    failBlobCounts() {
      isFailing = true;
    },
    mendBlobCounts() {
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
    await tasks.run(taskProposing({ roots: [annotation.link], blobs: [annotation] }));
    return { annotation: new LinkValue(annotation.link) };
  },
).taking("note", noteSchema);

export const lateNote = encodeObject(noteSchema, { text: "written before it failed" });

export const writeThenFail = actionOver(schema("Write Then Fail", {}), schema("Nothing", {}), async (_, tasks) => {
  await tasks.run(taskProposing({ roots: [lateNote.link], blobs: [lateNote, ...noteSchema.blobs] }));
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

export const queryableOfApp = ({ functions }: App): Queryable =>
  new TableQueryable(new Store(new BlobsBackend(nodeDatabase())), new FunctionTable(functions));

export function clientOf(queryable: Queryable, app: App = appListing()): Client {
  const [near, far] = channelEnds();
  new Runtime(queryable, app).serve(far);
  return new Client(near);
}
