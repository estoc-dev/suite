import { sendMessage } from "@estoc/correspondence";
import { type Link, LinkValue } from "@estoc/object";
import { FunctionTable, perform, SqliteBackend, Store } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { type Correspondent, Correspondents } from "../../correspondence/test/correspondents.ts";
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

/** why: with the mailbox of `to`, for the tests that send by the `send` of `@estoc/mailbox`. */
export async function writeText(from: Correspondent, to: Correspondent, text: string) {
  const { message } = (await perform(from.tasks, writeTextMessage, textRequestOf(from, to, text))).result.data;
  return { root: message, mailbox: new LinkValue(to.inbox.mailbox) };
}

export async function sayText(from: Correspondent, to: Correspondent, text: string): Promise<void> {
  const { result } = await perform(from.tasks, writeTextMessage, textRequestOf(from, to, text));
  await perform(from.tasks, sendMessage, result.data, from.environment);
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
