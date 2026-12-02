import { encodeObject, LinkValue, linkOf, rootSchema } from "@estoc/object";
import { link, optional, schema, string } from "@estoc/schema";
import { SqliteBackend, Store } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { onTestFinished } from "vitest";
import {
  type App,
  type Channel,
  Client,
  type List,
  type ListedAction,
  portChannel,
  Runtime,
  storeLists,
} from "../src/index.ts";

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

export const appListing = (lists: readonly List[] = [], actions: readonly ListedAction[] = []): App => ({
  lists: [...storeLists, ...lists],
  actions,
  functions: [],
});

export function clientOf(store: Store, lists: readonly List[] = [], actions: readonly ListedAction[] = []): Client {
  const [near, far] = channelEnds();
  new Runtime(store, appListing(lists, actions)).serve(far);
  return new Client(near);
}
