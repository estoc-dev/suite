import { type Identity, signatureSchema } from "@estoc/identity";
import { MailboxKey, type mailboxSchema, type Options } from "@estoc/mailbox";
import { DataObject, encodeObject, type Link, objectFitting, type TaggedObject } from "@estoc/object";
import { peopleServices } from "@estoc/people";
import type { Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { ActionHost } from "@estoc/task";
import { type Faults, MemoryNetwork, type Queue } from "../../mailbox/test/memory-network.ts";
import { receiveAt, StoredPost } from "../../mailbox/test/stored-post.ts";
import { receiveObject } from "../../task/test/hosts.ts";
import { makeCard, recordCard, sendMessage, writeMessage } from "../src/index.ts";
import { messagesIn, newQueryable, ownIdentity, recordSecretKey } from "./fixtures.ts";

export const noteSchema = schema("Note", { text: string() });

export async function readHeldObject({ store }: Queryable, link: Link<unknown>): Promise<TaggedObject> {
  return (await store.readHead()).readObject(link);
}

export interface Correspondent {
  readonly queryable: Queryable;
  readonly host: ActionHost;
  readonly identity: Identity;
  readonly queue: Queue;
  readonly mailbox: DataObject<typeof mailboxSchema>;
  readonly card: DataObject<typeof signatureSchema>;
  readonly environment: Options;
}

export class Correspondents {
  readonly network: MemoryNetwork;
  readonly #emptyQueryable: () => Queryable;
  #now = 0;
  #keyFill = 0;

  constructor(faults: Faults = {}, emptyQueryable: () => Queryable = newQueryable) {
    this.network = new MemoryNetwork(faults);
    this.#emptyQueryable = emptyQueryable;
  }

  async join(name: string): Promise<Correspondent> {
    const queryable = this.#emptyQueryable();
    const host = new ActionHost(queryable, () => ++this.#now, peopleServices);
    const own = ownIdentity(++this.#keyFill);
    await recordSecretKey(queryable.store, own);
    return this.makeCardFor(
      { queryable, host, identity: own.identity, environment: { transports: [this.network.transport] } },
      name,
    );
  }

  async makeCardFor(
    { queryable, host, identity, environment }: Omit<Correspondent, "queue" | "mailbox" | "card">,
    name: string,
  ): Promise<Correspondent> {
    const queue = this.network.queue();
    const post = new StoredPost(host, environment);
    const { mailbox } = await post.openInbox(await MailboxKey.generate(), queue.transport);
    const request = encodeObject(makeCard.requestSchema, {
      actor: identity.object,
      name,
      mailbox,
    });
    const { result } = await host.perform(makeCard, request);
    const card = new DataObject(await readHeldObject(queryable, result.data.card.link), signatureSchema);
    return { queryable, host, identity, queue, mailbox, card, environment };
  }
}

export async function recordCardOf({ card }: Correspondent, at: Correspondent): Promise<void> {
  await receiveObject(at.host, card);
  await at.host.perform(recordCard, encodeObject(recordCard.requestSchema, { card }));
}

export async function writeNote({ queryable }: Correspondent, text: string) {
  const note = encodeObject(noteSchema, { text });
  await queryable.store.commit({ roots: [note], at: 0 });
  return note;
}

export const writeRequestDataOf = (from: Correspondent, to: Correspondent, body: TaggedObject) => ({
  actor: from.identity.object,
  to: to.identity.object,
  body,
});

export const writeRequestOf = (from: Correspondent, to: Correspondent, body: TaggedObject) =>
  encodeObject(writeMessage.requestSchema, writeRequestDataOf(from, to, body));

export async function writeMessageFrom(from: Correspondent, to: Correspondent, body: TaggedObject) {
  const { result } = await from.host.perform(writeMessage, writeRequestOf(from, to, body));
  return { message: await result.readLinkedBlob(result.data.message.link) };
}

export async function writeAndSend(from: Correspondent, to: Correspondent, body: TaggedObject) {
  const { message } = await writeMessageFrom(from, to, body);
  await from.host.perform(sendMessage.boundTo(from.environment), encodeObject(sendMessage.requestSchema, { message }));
  return { message };
}

export async function say(from: Correspondent, to: Correspondent, text: string): Promise<void> {
  await writeAndSend(from, to, await writeNote(from, text));
}

export const giveCardOf = (from: Correspondent, to: Correspondent) => writeAndSend(from, to, from.card);

export async function receiveWhatWaits({ host, mailbox, queue }: Correspondent): Promise<void> {
  for (const ciphertext of queue.take()) await receiveAt(host, mailbox, ciphertext);
}

type Line = [from: Link<unknown>, to: Link<unknown>, text: string];

export async function linesIn({ queryable }: Correspondent): Promise<Line[]> {
  const lines: Line[] = [];
  for (const { from, to, body } of await messagesIn(queryable)) {
    const note = await objectFitting(await (await queryable.store.readHead()).readObject(body), noteSchema);
    if (note !== undefined) lines.push([from, to, note.data.text]);
  }
  return lines;
}
