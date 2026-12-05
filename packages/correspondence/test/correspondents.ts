import type { SignatureData, SignedIdentityObject } from "@estoc/identity";
import { type Inbox, type Options, Post, send } from "@estoc/mailbox";
import { type EncodedObject, encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import { type DataOf, schema, string } from "@estoc/schema";
import { perform, ReceiveBundleTask, type Store, Tasks } from "@estoc/store";
import { type Faults, MemoryNetwork, type Queue } from "../../mailbox/test/memory-network.ts";
import { makeCard, recordCard, writeMessage } from "../src/index.ts";
import { messagesIn, newStore, publish, recordSecretKey, secretKey } from "./fixtures.ts";

export const noteSchema = schema("Note", { text: string() });

export interface Correspondent {
  readonly store: Store;
  readonly tasks: Tasks;
  readonly signedIdentity: SignedIdentityObject;
  readonly inbox: Inbox;
  readonly queue: Queue;
  readonly card: Link<EncodedObject<SignatureData>>;
  readonly environment: Options;
}

export class Correspondents {
  readonly network: MemoryNetwork;
  readonly #emptyStore: () => Store;
  #now = 0;
  #keyFill = 0;

  constructor(faults: Faults = {}, emptyStore: () => Store = newStore) {
    this.network = new MemoryNetwork(faults);
    this.#emptyStore = emptyStore;
  }

  async join(name: string): Promise<Correspondent> {
    const store = this.#emptyStore();
    const tasks = new Tasks(store, () => ++this.#now);
    const key = secretKey(++this.#keyFill);
    const signedIdentity = await publish(key.signer, { at: 0 });
    await store.commit({ roots: [signedIdentity.link], blobs: signedIdentity.blobs });
    await recordSecretKey(store, key);
    return this.makeCardFor(
      { store, tasks, signedIdentity, environment: { transports: [this.network.transport] } },
      name,
    );
  }

  async makeCardFor(
    { store, tasks, signedIdentity, environment }: Omit<Correspondent, "inbox" | "queue" | "card">,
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
    return { store, tasks, signedIdentity, inbox, queue, card, environment };
  }
}

export async function recordCardOf({ store, card }: Correspondent, at: Correspondent): Promise<void> {
  const blobs = [...(await store.closure(card)).values()];
  await at.tasks.run(new ReceiveBundleTask({ link: card as Link<never>, blobs: () => blobs }));
  await perform(at.tasks, recordCard, { card: new LinkValue(card) });
}

export async function writeNote({ store }: Correspondent, text: string) {
  const note = encodeObject(noteSchema, { text });
  await store.commit({ roots: [note.link], blobs: [note.bytes, ...noteSchema.blobs] });
  return note;
}

export const writeRequestOf = (from: Correspondent, to: Correspondent, body: Link<unknown>) => ({
  actor: new LinkValue(from.signedIdentity.link),
  card: new LinkValue(to.card),
  body: new LinkValue(body),
});

export const sendRequestOf = ({ message, mailbox }: DataOf<typeof writeMessage.resultSchema>) => ({
  root: message,
  mailbox,
});

export async function say(from: Correspondent, to: Correspondent, text: string): Promise<void> {
  const body = await writeNote(from, text);
  const { result } = await perform(from.tasks, writeMessage, writeRequestOf(from, to, body.link));
  await perform(from.tasks, send, sendRequestOf(result.data), from.environment);
}

export async function receiveWhatWaits({ inbox, queue }: Correspondent): Promise<void> {
  for (const ciphertext of queue.take()) await inbox.receive(ciphertext);
}

export async function linesIn({
  store,
}: Correspondent): Promise<[from: Link<unknown>, to: Link<unknown>, text: string][]> {
  return Promise.all(
    (await messagesIn(store)).map(async ({ from, to, body }) => {
      const { data } = await readObject(store, body, noteSchema);
      return [from, to, data.text];
    }),
  );
}
