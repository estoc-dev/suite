import { type SignedIdentity, signatureSchema } from "@estoc/identity";
import { deliver, MailboxKey, mailboxSchema, type Options, undeliveredDispatches } from "@estoc/mailbox";
import { DataObject, encodeObject, type Link, objectFitting, type TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { ActionHost } from "@estoc/task";
import { type Faults, MemoryNetwork, type Queue } from "../../mailbox/test/memory-network.ts";
import { type StoredInbox, StoredPost } from "../../mailbox/test/stored-post.ts";
import { receiveObject } from "../../task/test/hosts.ts";
import { makeCard, recordCard, writeMessage } from "../src/index.ts";
import { messagesIn, newQueryable, publish, recordSecretKey, secretKey } from "./fixtures.ts";

export const noteSchema = schema("Note", { text: string() });

export async function readHeldObject({ store }: Queryable, link: Link<unknown>): Promise<TaggedObject> {
  return (await store.readHead()).readObject(link);
}

export interface Correspondent {
  readonly queryable: Queryable;
  readonly host: ActionHost;
  readonly signedIdentity: SignedIdentity;
  readonly inbox: StoredInbox;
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
    const host = new ActionHost(queryable, () => ++this.#now);
    const key = secretKey(++this.#keyFill);
    const signedIdentity = await publish(key.signer, { at: 0 });
    await queryable.store.commit({ roots: [signedIdentity.object], at: 0 });
    await recordSecretKey(queryable.store, key);
    return this.makeCardFor(
      { queryable, host, signedIdentity, environment: { transports: [this.network.transport] } },
      name,
    );
  }

  async makeCardFor(
    { queryable, host, signedIdentity, environment }: Omit<Correspondent, "inbox" | "queue" | "mailbox" | "card">,
    name: string,
  ): Promise<Correspondent> {
    const queue = this.network.queue();
    const inbox = await new StoredPost(host, environment).openInbox(await MailboxKey.generate(), queue.transport);
    const mailbox = new DataObject(await readHeldObject(queryable, inbox.mailbox), mailboxSchema);
    const request = encodeObject(makeCard.requestSchema, {
      actor: signedIdentity.object,
      name,
      mailbox,
    });
    const written = (await host.perform(makeCard, request)).result.data.card;
    const card = new DataObject(await readHeldObject(queryable, written.link), signatureSchema);
    return { queryable, host, signedIdentity, inbox, queue, mailbox, card, environment };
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
  actor: from.signedIdentity.object,
  to: to.signedIdentity.identity.root.object,
  body,
});

export const writeRequestOf = (from: Correspondent, to: Correspondent, body: TaggedObject) =>
  encodeObject(writeMessage.requestSchema, writeRequestDataOf(from, to, body));

export async function writeMessageFrom(from: Correspondent, to: Correspondent, body: TaggedObject) {
  const { result } = await from.host.perform(writeMessage, writeRequestOf(from, to, body));
  return { message: await result.readLinkedBlob(result.data.message.link) };
}

/** why: one after another, as what delivers the Dispatches of a store does for each that waits. */
export async function deliverDispatchesOf({ host, environment }: Correspondent): Promise<void> {
  const waiting = await (await host.reading()).bind(undeliveredDispatches).readRoots();
  for (const row of waiting) {
    const request = { dispatch: await row.readLinkedBlob(row.data.dispatch.link) };
    await host.perform(deliver.boundTo(environment), encodeObject(deliver.requestSchema, request));
  }
}

export async function writeAndSend(from: Correspondent, to: Correspondent, body: TaggedObject) {
  const written = await writeMessageFrom(from, to, body);
  await deliverDispatchesOf(from);
  return written;
}

export async function say(from: Correspondent, to: Correspondent, text: string): Promise<void> {
  await writeAndSend(from, to, await writeNote(from, text));
}

export const giveCardOf = (from: Correspondent, to: Correspondent) => writeAndSend(from, to, from.card);

export async function receiveWhatWaits({ inbox, queue }: Correspondent): Promise<void> {
  for (const ciphertext of queue.take()) await inbox.receive(ciphertext);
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
