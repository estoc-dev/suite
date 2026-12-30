import { encodeObject, type Link } from "@estoc/object";
import { ascending, FunctionTable, type Queryable, QueryableSnapshot } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { type Correspondent, Correspondents, deliverDispatchesOf } from "../../correspondence/test/correspondents.ts";
import { chatApp } from "../src/app.ts";
import { chatMessages, writeTextMessage } from "../src/index.ts";

const emptyQueryable = (): Queryable =>
  new TableQueryable(
    new Store(new BlobsBackend(nodeMemoryDatabase())),
    nodeMemoryDatabase(),
    new FunctionTable(chatApp.functions),
  );

export const chatters = (): Correspondents => new Correspondents({}, emptyQueryable);

export const identifierOf = ({ signedIdentity }: Correspondent): Link<unknown> => signedIdentity.identity.identifier;

export const textRequestOf = (from: Correspondent, to: Correspondent, text: string) =>
  encodeObject(writeTextMessage.requestSchema, {
    actor: from.signedIdentity.object,
    to: to.signedIdentity.identity.root.object,
    text,
  });

export async function sayText(from: Correspondent, to: Correspondent, text: string): Promise<void> {
  await from.host.perform(writeTextMessage, textRequestOf(from, to, text));
  await deliverDispatchesOf(from);
}

export type ListedChatMessage = [from: Link<unknown>, to: Link<unknown>, text: string, isUndelivered: boolean];

export async function chatMessagesIn({ queryable }: Correspondent): Promise<ListedChatMessage[]> {
  const listed: ListedChatMessage[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
    chatMessages.orderedBy(ascending("at"), ascending("message")),
  ))
    listed.push([data.from.link, data.to.link, data.text, data.undeliveredBundle !== undefined]);
  return listed;
}
