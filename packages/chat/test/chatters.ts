import { sendMessage } from "@estoc/correspondence";
import { type DataObject, encodeObject, type Link } from "@estoc/object";
import { ascending, FunctionTable, type Queryable, QueryableSnapshot } from "@estoc/query";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { type Correspondent, Correspondents } from "../../correspondence/test/correspondents.ts";
import { newRecordStore } from "../../record/test/stores.ts";
import { chatApp } from "../src/app.ts";
import { chatMessages, writeTextMessage } from "../src/index.ts";

const emptyQueryable = (): Queryable =>
  new TableQueryable(
    newRecordStore(new BlobsBackend(nodeMemoryDatabase())),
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

export const sendRequestOf = async (written: DataObject<typeof writeTextMessage.resultSchema>) =>
  encodeObject(sendMessage.requestSchema, { message: await written.readLinkedBlob(written.data.message.link) });

export async function sayText(from: Correspondent, to: Correspondent, text: string): Promise<void> {
  const { result } = await writeTextMessage.perform(from.tasks, textRequestOf(from, to, text));
  await sendMessage.boundTo(from.environment).perform(from.tasks, await sendRequestOf(result));
}

export type ListedChatMessage = [from: Link<unknown>, to: Link<unknown>, text: string, hasOutbound: boolean];

export async function chatMessagesIn({ queryable }: Correspondent): Promise<ListedChatMessage[]> {
  const listed: ListedChatMessage[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.snapshot()).rowsInOrderOf(
    chatMessages.orderedBy(ascending("at"), ascending("message")),
  ))
    listed.push([data.from.link, data.to.link, data.text, data.outboundBundle !== undefined]);
  return listed;
}
