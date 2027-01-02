import type { Identity, signatureSchema } from "@estoc/identity";
import { deliverBundleSchema, deliveryService, MailboxKey, type mailboxSchema, type Options } from "@estoc/mailbox";
import { type DataObject, encodeObject, type Link, objectFitting, type TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { ActionHost, type Clock } from "@estoc/task";
import { assert } from "vitest";
import { signAt } from "../../keyring/test/signing.ts";
import { type Faults, MemoryNetwork, type Queue } from "../../mailbox/test/memory-network.ts";
import { receiveAt, StoredPost } from "../../mailbox/test/stored-post.ts";
import { readRows } from "../../query/test/read-rows.ts";
import { receiveObject } from "../../task/test/hosts.ts";
import { cardSchema, messageDeliveries, messageSchema, recordCard } from "../src/index.ts";
import { messagesIn, newQueryable, ownIdentity, recordSecretKey, services } from "./fixtures.ts";

export const noteSchema = schema("Note", { text: string() });

export async function readHeldObject({ store }: Queryable, link: Link<unknown>): Promise<TaggedObject> {
  return (await store.readHead()).readObject(link);
}

export interface Correspondent {
  readonly queryable: Queryable;
  readonly host: ActionHost;
  readonly clock: Clock;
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
    const clock = () => ++this.#now;
    const environment = { transports: [this.network.transport] };
    const host = new ActionHost(queryable, clock, [...services, deliveryService(environment)]);
    const own = ownIdentity(++this.#keyFill);
    await recordSecretKey(queryable.store, own);
    return this.makeCardFor({ queryable, host, clock, identity: own.identity, environment }, name);
  }

  async makeCardFor(
    { queryable, host, clock, identity, environment }: Omit<Correspondent, "queue" | "mailbox" | "card">,
    name: string,
  ): Promise<Correspondent> {
    const queue = this.network.queue();
    const post = new StoredPost(host, environment);
    const { mailbox } = await post.openInbox(await MailboxKey.generate(), queue.transport);
    const card = await signAt(host, identity, encodeObject(cardSchema, { name, mailbox, at: clock() }));
    return { queryable, host, clock, identity, queue, mailbox, card, environment };
  }
}

export async function recordCardOf({ card }: Correspondent, at: Correspondent): Promise<void> {
  await receiveObject(at.host, card);
  await at.host.perform(recordCard, encodeObject(recordCard.requestSchema, { card }));
}

export async function writeNote({ queryable }: Correspondent, text: string) {
  const note = encodeObject(noteSchema, { text });
  await queryable.store.commit([note]);
  return note;
}

export async function writeMessageFrom(
  { host, identity, clock }: Correspondent,
  to: Correspondent,
  body: TaggedObject,
) {
  const message = encodeObject(messageSchema, { to: to.identity.object, body, at: clock() });
  return { message: await signAt(host, identity, message) };
}

export async function requestToDeliver(message: Link<unknown>, { host }: Correspondent) {
  const [delivery] = await readRows(await host.reading(), messageDeliveries.rowsWhere("message", message));
  assert.exists(delivery);
  const { mailbox, outcome } = delivery.data;
  return encodeObject(deliverBundleSchema, {
    bundle: await delivery.readLinkedObject(delivery.data.message.link),
    mailbox: await delivery.readLinkedBlob(mailbox.link),
    ...(outcome !== undefined && { after: await delivery.readLinkedBlob(outcome.link) }),
  });
}

export async function send(message: Link<unknown>, from: Correspondent): Promise<void> {
  await from.host.write(await requestToDeliver(message, from));
}

export async function writeAndSend(from: Correspondent, to: Correspondent, body: TaggedObject) {
  const { message } = await writeMessageFrom(from, to, body);
  await send(message.link, from);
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
