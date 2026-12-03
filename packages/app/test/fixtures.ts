import { type Channel, portChannel } from "@estoc/channel";
import { encodeObject, LinkValue, linkOf, rootSchema, type ValueMap } from "@estoc/object";
import { link, optional, schema, string } from "@estoc/schema";
import { FunctionTable, type NamedFunction, SqliteBackend, Store } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { onTestFinished } from "vitest";
import { type App, Client, type List, type ListedAction, Runtime, storeLists } from "../src/index.ts";

export const noteSchema = schema("Note", { text: string(), image: optional(link()) });
export const image = new TextEncoder().encode("not an object");
export const note = encodeObject(noteSchema, { text: "with an image", image: new LinkValue(linkOf(image)) });

export const noteBlobs = [rootSchema.bytes, noteSchema.bytes, image, note.bytes];

export async function storeOfNote(backend = new SqliteBackend(nodeDatabases())): Promise<Store> {
  const store = new Store(backend);
  await store.commit({ roots: [note.link], blobs: noteBlobs });
  return store;
}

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
