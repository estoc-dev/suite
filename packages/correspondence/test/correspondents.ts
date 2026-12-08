import type { CollectionQueryable } from "@estoc/collection";
import type { SignatureData, SignedIdentityObject } from "@estoc/identity";
import { type Inbox, type Options, Post } from "@estoc/mailbox";
import { type EncodedObject, encodeObject, type Link, LinkValue, readObjectNaming } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { perform, ReceiveBundleTask, Tasks } from "@estoc/task";
import { type Faults, MemoryNetwork, type Queue } from "../../mailbox/test/memory-network.ts";
import { makeCard, recordCard, sendMessage, writeMessage } from "../src/index.ts";
import { messagesIn, newQueryable, publish, recordSecretKey, secretKey } from "./fixtures.ts";

export const noteSchema = schema("Note", { text: string() });

export interface Correspondent {
  readonly queryable: CollectionQueryable;
  readonly tasks: Tasks;
  readonly signedIdentity: SignedIdentityObject;
  readonly inbox: Inbox;
  readonly queue: Queue;
  readonly card: Link<EncodedObject<SignatureData>>;
  readonly environment: Options;
}

export class Correspondents {
  readonly network: MemoryNetwork;
  readonly #emptyQueryable: () => CollectionQueryable;
  #now = 0;
  #keyFill = 0;

  constructor(faults: Faults = {}, emptyQueryable: () => CollectionQueryable = newQueryable) {
    this.network = new MemoryNetwork(faults);
    this.#emptyQueryable = emptyQueryable;
  }

  async join(name: string): Promise<Correspondent> {
    const queryable = this.#emptyQueryable();
    const tasks = new Tasks(queryable, () => ++this.#now);
    const key = secretKey(++this.#keyFill);
    const signedIdentity = await publish(key.signer, { at: 0 });
    await queryable.store.commit({ roots: [signedIdentity.link], blobs: signedIdentity.blobs });
    await recordSecretKey(queryable.store, key);
    return this.makeCardFor(
      { queryable, tasks, signedIdentity, environment: { transports: [this.network.transport] } },
      name,
    );
  }

  async makeCardFor(
    { queryable, tasks, signedIdentity, environment }: Omit<Correspondent, "inbox" | "queue" | "card">,
    name: string,
  ): Promise<Correspondent> {
    const queue = this.network.queue();
    const inbox = await new Post(tasks, environment).openInbox(() => queue.transport);
    const request = {
      actor: new LinkValue(signedIdentity.link),
      name,
      mailbox: new LinkValue(inbox.mailbox),
    };
    const card = (await perform(tasks, makeCard, request)).result.data.card.link;
    return { queryable, tasks, signedIdentity, inbox, queue, card, environment };
  }
}

export async function recordCardOf({ queryable, card }: Correspondent, at: Correspondent): Promise<void> {
  const blobs = [...(await queryable.store.closure(card)).values()];
  await at.tasks.run(new ReceiveBundleTask({ link: card as Link<never>, blobs: () => blobs }));
  await perform(at.tasks, recordCard, { card: new LinkValue(card) });
}

export async function writeNote({ queryable }: Correspondent, text: string) {
  const note = encodeObject(noteSchema, { text });
  await queryable.store.commit({ roots: [note.link], blobs: [note.bytes, ...noteSchema.blobs] });
  return note;
}

export const writeRequestOf = (from: Correspondent, to: Correspondent, body: Link<unknown>) => ({
  actor: new LinkValue(from.signedIdentity.link),
  to: new LinkValue(to.signedIdentity.identity.identifier),
  body: new LinkValue(body),
});

export async function writeAndSend(from: Correspondent, to: Correspondent, body: Link<unknown>) {
  const { result } = await perform(from.tasks, writeMessage, writeRequestOf(from, to, body));
  await perform(from.tasks, sendMessage, result.data, from.environment);
  return result.data;
}

export async function say(from: Correspondent, to: Correspondent, text: string): Promise<void> {
  await writeAndSend(from, to, (await writeNote(from, text)).link);
}

export const giveCardOf = (from: Correspondent, to: Correspondent) => writeAndSend(from, to, from.card);

export async function receiveWhatWaits({ inbox, queue }: Correspondent): Promise<void> {
  for (const ciphertext of queue.take()) await inbox.receive(ciphertext);
}

type Line = [from: Link<unknown>, to: Link<unknown>, text: string];

export async function linesIn({ queryable }: Correspondent): Promise<Line[]> {
  const lines: Line[] = [];
  for (const { from, to, body } of await messagesIn(queryable)) {
    const note = await readObjectNaming(queryable.store, body, noteSchema);
    if (note !== undefined) lines.push([from, to, note.data.text]);
  }
  return lines;
}
