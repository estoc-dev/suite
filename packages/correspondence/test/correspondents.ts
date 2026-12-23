import { type SignedIdentity, signatureSchema } from "@estoc/identity";
import { type Inbox, MailboxKey, mailboxSchema, type Options, Post } from "@estoc/mailbox";
import {
  Closure,
  DataObject,
  encodeObject,
  type Link,
  objectFitting,
  Reference,
  type TaggedObject,
} from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { schema, string } from "@estoc/schema";
import { perform, ReceiveBundleTask, Tasks } from "@estoc/task";
import { type Faults, MemoryNetwork, type Queue } from "../../mailbox/test/memory-network.ts";
import { makeCard, recordCard, sendMessage, writeMessage } from "../src/index.ts";
import { messagesIn, newQueryable, publish, recordSecretKey, secretKey } from "./fixtures.ts";

export const noteSchema = schema("Note", { text: string() });

/** why: read with its closure, as tests hand what one store holds to another, which holds none of it. */
export async function readHeldObject({ store }: Queryable, link: Link<unknown>): Promise<TaggedObject> {
  const snapshot = await store.snapshot();
  return (await Closure.readFrom(await snapshot.readObject(link), snapshot)).root;
}

export interface Correspondent {
  readonly queryable: Queryable;
  readonly tasks: Tasks;
  readonly signedIdentity: SignedIdentity;
  readonly inbox: Inbox;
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
    const tasks = new Tasks(queryable, () => ++this.#now);
    const key = secretKey(++this.#keyFill);
    const signedIdentity = await publish(key.signer, { at: 0 });
    await queryable.store.commit({ roots: [signedIdentity.object] });
    await recordSecretKey(queryable.store, key);
    return this.makeCardFor(
      { queryable, tasks, signedIdentity, environment: { transports: [this.network.transport] } },
      name,
    );
  }

  async makeCardFor(
    { queryable, tasks, signedIdentity, environment }: Omit<Correspondent, "inbox" | "queue" | "mailbox" | "card">,
    name: string,
  ): Promise<Correspondent> {
    const queue = this.network.queue();
    const inbox = await new Post(tasks, environment).openInbox(await MailboxKey.generate(), queue.transport);
    const mailbox = new DataObject(await readHeldObject(queryable, inbox.mailbox), mailboxSchema);
    const request = encodeObject(makeCard.requestSchema, {
      actor: Reference.fromBlob(signedIdentity.object),
      name,
      mailbox: Reference.fromBlob(mailbox),
    });
    const written = (await perform(tasks, makeCard, request)).result.data.card;
    const card = new DataObject(await readHeldObject(queryable, written.link), signatureSchema);
    return { queryable, tasks, signedIdentity, inbox, queue, mailbox, card, environment };
  }
}

export async function recordCardOf({ card }: Correspondent, at: Correspondent): Promise<void> {
  await at.tasks.run(new ReceiveBundleTask(card));
  await perform(at.tasks, recordCard, encodeObject(recordCard.requestSchema, { card: Reference.fromBlob(card) }));
}

export async function writeNote({ queryable }: Correspondent, text: string) {
  const note = encodeObject(noteSchema, { text });
  await queryable.store.commit({ roots: [note] });
  return note;
}

export const writeRequestOf = (from: Correspondent, to: Correspondent, body: TaggedObject) =>
  encodeObject(writeMessage.requestSchema, {
    actor: Reference.fromBlob(from.signedIdentity.object),
    to: Reference.fromBlob(to.signedIdentity.identity.root.object),
    body: Reference.fromBlob(body),
  });

export async function writeAndSend(from: Correspondent, to: Correspondent, body: TaggedObject) {
  const { result } = await perform(from.tasks, writeMessage, writeRequestOf(from, to, body));
  await perform(
    from.tasks,
    sendMessage.boundTo(from.environment),
    encodeObject(sendMessage.requestSchema, result.data),
  );
  return result.data;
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
    const note = await objectFitting(await (await queryable.store.snapshot()).readObject(body), noteSchema);
    if (note !== undefined) lines.push([from, to, note.data.text]);
  }
  return lines;
}
