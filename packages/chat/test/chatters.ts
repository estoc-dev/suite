import { encodeObject, type Link } from "@estoc/object";
import { ascending, type Queryable, QueryableSnapshot } from "@estoc/query";
import { BlobsBackend, Store } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import {
  type Correspondent,
  Correspondents,
  writeAndSend,
  writeMessageFrom,
} from "../../correspondence/test/correspondents.ts";
import { chatMessages, textSchema } from "../src/index.ts";

const emptyQueryable = (): Queryable =>
  new TableQueryable(new Store(new BlobsBackend(nodeMemoryDatabase())), nodeMemoryDatabase());

export const chatters = (): Correspondents => new Correspondents({}, emptyQueryable);

export const writeText = (from: Correspondent, to: Correspondent, text: string) =>
  writeMessageFrom(from, to, encodeObject(textSchema, { text }));

export async function sayText(from: Correspondent, to: Correspondent, text: string): Promise<void> {
  await writeAndSend(from, to, encodeObject(textSchema, { text }));
}

export type ListedChatMessage = [from: Link<unknown>, to: Link<unknown>, text: string, hasOutbound: boolean];

export async function chatMessagesIn({ queryable }: Correspondent): Promise<ListedChatMessage[]> {
  const listedMessages: ListedChatMessage[] = [];
  for (const { data } of await new QueryableSnapshot(queryable, await queryable.store.readHead()).rowsInOrderOf(
    chatMessages.orderedBy(ascending("at"), ascending("message")),
  ))
    listedMessages.push([data.from.link, data.to.link, data.text, data.outboundBundle !== undefined]);
  return listedMessages;
}
