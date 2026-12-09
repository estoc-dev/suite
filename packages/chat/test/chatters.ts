import { CollectionQueryable, FunctionTable, rowsInOrderOf } from "@estoc/collection";
import { sendMessage } from "@estoc/correspondence";
import { type Link, LinkValue } from "@estoc/object";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeDatabase } from "@estoc/store/node";
import { perform } from "@estoc/task";
import { type Correspondent, Correspondents } from "../../correspondence/test/correspondents.ts";
import { chatApp } from "../src/app.ts";
import { chatMessages, writeTextMessage } from "../src/index.ts";

const emptyQueryable = (): CollectionQueryable =>
  new CollectionQueryable(new Store(new BlobsBackend(nodeDatabase())), new FunctionTable(chatApp.functions));

export const chatters = (): Correspondents => new Correspondents({}, emptyQueryable);

export const identifierOf = ({ signedIdentity }: Correspondent): Link<unknown> => signedIdentity.identity.identifier;

export const textRequestOf = (from: Correspondent, to: Correspondent, text: string) => ({
  actor: new LinkValue(from.signedIdentity.link),
  to: new LinkValue(identifierOf(to)),
  text,
});

export async function sayText(from: Correspondent, to: Correspondent, text: string): Promise<void> {
  const { result } = await perform(from.tasks, writeTextMessage, textRequestOf(from, to, text));
  await perform(from.tasks, sendMessage, result.data, from.environment);
}

export type ListedChatMessage = [from: Link<unknown>, to: Link<unknown>, text: string, hasOutbound: boolean];

export async function chatMessagesIn({ queryable }: Correspondent): Promise<ListedChatMessage[]> {
  const listed: ListedChatMessage[] = [];
  for (const { data } of await rowsInOrderOf(
    chatMessages.boundTo(queryable.collectionOf(await queryable.store.snapshot())).orderedBy("at", "message"),
  ))
    listed.push([data.from.link, data.to.link, data.text, data.hasOutbound]);
  return listed;
}
