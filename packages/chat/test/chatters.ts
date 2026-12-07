import { send } from "@estoc/mailbox";
import { type Link, LinkValue } from "@estoc/object";
import { FunctionTable, perform, SqliteBackend, Store } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { type Correspondent, Correspondents, sendRequestOf } from "../../correspondence/test/correspondents.ts";
import { chatApp } from "../src/app.ts";
import { chatMessages, writeTextMessage } from "../src/index.ts";

const emptyStore = (): Store => new Store(new SqliteBackend(nodeDatabases()), new FunctionTable(chatApp.functions));

export const chatters = (): Correspondents => new Correspondents({}, emptyStore);

export const identifierOf = ({ signedIdentity }: Correspondent): Link<unknown> => signedIdentity.identity.identifier;

export const textRequestOf = (from: Correspondent, to: Correspondent, text: string) => ({
  actor: new LinkValue(from.signedIdentity.link),
  to: new LinkValue(identifierOf(to)),
  text,
});

export async function writeText(from: Correspondent, to: Correspondent, text: string) {
  return sendRequestOf((await perform(from.tasks, writeTextMessage, textRequestOf(from, to, text))).result.data);
}

export async function sayText(from: Correspondent, to: Correspondent, text: string): Promise<void> {
  await perform(from.tasks, send, await writeText(from, to, text), from.environment);
}

export type ListedChatMessage = [from: Link<unknown>, to: Link<unknown>, text: string, isFromContact: boolean];

export async function chatMessagesIn({ store }: Correspondent): Promise<ListedChatMessage[]> {
  const listed: ListedChatMessage[] = [];
  for await (const { data } of chatMessages.boundTo(await store.snapshot()).orderedBy("at", "message"))
    listed.push([data.from.link, data.to.link, data.text, data.isFromContact]);
  return listed;
}

export async function textsWithOutboundIn({ store }: Correspondent): Promise<[text: string, hasOutbound: boolean][]> {
  const listed: [text: string, hasOutbound: boolean][] = [];
  for await (const { data } of chatMessages.boundTo(await store.snapshot()).orderedBy("at", "message"))
    listed.push([data.text, data.hasOutbound]);
  return listed;
}
