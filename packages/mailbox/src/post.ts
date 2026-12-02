import type { Bundle } from "@estoc/bundle";
import { type Bytes, blobsOf, type EncodedObject, encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import type { Actor } from "@estoc/people";
import { secretSchema, type UnixMilliseconds } from "@estoc/schema";
import {
  joinedBatch,
  type Reading,
  RefusedBatch,
  receiveBundle,
  type TaskOutcome,
  type Tasks,
  writtenObjectsOf,
} from "@estoc/store";
import { Correspondence } from "./correspondence.ts";
import { heldMailboxKeys } from "./held-mailbox-keys.ts";
import { MailboxKey } from "./key.ts";
import { decodeTransport, type Mailbox, mailboxAt, type Options, type Transport } from "./mailbox.ts";
import type { Pickup } from "./pickup.ts";
import { type MailboxData, type MailboxKeyData, mailboxKeySchema, mailboxSchema, outboundSchema } from "./schema.ts";

export interface Delivery {
  readonly direction: "inbound" | "outbound";
  readonly bundle: Link<never>;
  readonly mailbox: Link<EncodedObject<MailboxData>>;
  readonly at: UnixMilliseconds;
  readonly link: Link<EncodedObject>;
}

type TransportBytes = { readonly bytes: Bytes<EncodedObject> };

async function recordMailboxKey(
  {
    key,
    mailbox,
    parts,
  }: {
    readonly key: EncodedObject<MailboxKeyData>;
    readonly mailbox: EncodedObject<MailboxData>;
    readonly parts: readonly EncodedObject[];
  },
  { at }: Reading,
): Promise<TaskOutcome<void>> {
  return {
    output: undefined,
    batch: joinedBatch(
      { statements: [key.link], blobs: [key, mailbox, ...parts].flatMap((each) => blobsOf(each)) },
      writtenObjectsOf([mailbox.link], at),
    ),
  };
}

async function recordOutbound(
  { bundle, mailbox }: { readonly bundle: Link<never>; readonly mailbox: Link<EncodedObject<MailboxData>> },
  { at }: Reading,
): Promise<TaskOutcome<Delivery>> {
  const outbound = encodeObject(outboundSchema, {
    bundle: new LinkValue(bundle),
    mailbox: new LinkValue(mailbox),
    at,
  });
  return {
    output: { direction: "outbound", bundle, mailbox, at, link: outbound.link },
    batch: { statements: [outbound.link], blobs: blobsOf(outbound) },
  };
}

async function receiveAt(
  { mailbox, bundle }: { readonly mailbox: EncodedObject<MailboxData>; readonly bundle: Bundle },
  reading: Reading,
): Promise<TaskOutcome<Delivery>> {
  const { output: inbound, batch } = await receiveBundle({ bundle, via: mailbox }, reading);
  return {
    output: { direction: "inbound", bundle: bundle.link, mailbox: mailbox.link, at: reading.at, link: inbound.link },
    batch,
  };
}

export class Post {
  readonly #tasks: Tasks;
  readonly #transports: readonly Transport[];

  constructor(tasks: Tasks, { transports }: Options) {
    this.#tasks = tasks;
    this.#transports = transports;
  }

  correspondenceAs(actor: Actor): Correspondence {
    return new Correspondence(this, actor, this.#tasks);
  }

  async outbox(mailbox: Link<EncodedObject<MailboxData>>): Promise<Outbox> {
    const boundMailbox = await mailboxAt(mailbox, await this.#tasks.reading(), { transports: this.#transports });
    return new Outbox(boundMailbox, this.#tasks);
  }

  async openInbox(makeTransport: (publicKey: Uint8Array) => TransportBytes | Promise<TransportBytes>): Promise<Inbox> {
    const secretKey = crypto.getRandomValues(new Uint8Array(32));
    const key = await MailboxKey.fromSecretKey(secretKey);
    const { bytes } = await makeTransport(key.publicKey);
    const decoded = decodeTransport(bytes, this.#transports);
    if (decoded.transport === undefined) throw new Error(`no transport takes ${decoded.schema}`);
    const transport = decoded.object;
    const mailbox = encodeObject(mailboxSchema, {
      key: key.publicKey,
      transport: new LinkValue(transport.link),
    });
    const secret = encodeObject(secretSchema, { bytes: secretKey });
    const object = encodeObject(mailboxKeySchema, {
      mailbox: new LinkValue(mailbox.link),
      secret: new LinkValue(secret.link),
    });
    await this.#tasks.run(recordMailboxKey, { key: object, mailbox, parts: [secret, transport] });
    return this.#inbox(mailbox, object.link, key);
  }

  async inbox(key: Link<EncodedObject<MailboxKeyData>>): Promise<Inbox> {
    const reading = await this.#tasks.reading();
    const keys = heldMailboxKeys.rowsWhere("key", new LinkValue(key)).boundTo(reading.snapshot);
    for await (const { data } of keys) {
      const mailbox = await readObject(reading, data.mailbox.link, mailboxSchema);
      const secret = await readObject(reading, data.secret.link, secretSchema);
      const opener = await MailboxKey.fromSecretKey(secret.data.bytes);
      if (!opener.hasPublicKey(mailbox.data.key))
        throw new Error(`${mailbox.link} names another key than ${key} holds`);
      return this.#inbox(mailbox, key, opener);
    }
    throw new Error(`${key} is not a Mailbox Key among the records of the store`);
  }

  #inbox(mailbox: EncodedObject<MailboxData>, key: Link<EncodedObject<MailboxKeyData>>, opener: MailboxKey) {
    return new Inbox(mailbox, key, opener, this.#tasks);
  }
}

export class Outbox {
  readonly #mailbox: Mailbox;
  readonly #tasks: Tasks;

  constructor(mailbox: Mailbox, tasks: Tasks) {
    this.#mailbox = mailbox;
    this.#tasks = tasks;
  }

  get mailbox(): Link<EncodedObject<MailboxData>> {
    return this.#mailbox.link;
  }

  async send(root: Link<unknown>): Promise<Delivery> {
    const closure = await (await this.#tasks.reading()).closure(root);
    await this.#mailbox.send(root, closure.values());
    return this.#tasks.run(recordOutbound, { bundle: root as Link<never>, mailbox: this.mailbox });
  }
}

export class Inbox {
  readonly key: Link<EncodedObject<MailboxKeyData>>;
  readonly #mailbox: EncodedObject<MailboxData>;
  readonly #opener: MailboxKey;
  readonly #tasks: Tasks;

  constructor(
    mailbox: EncodedObject<MailboxData>,
    key: Link<EncodedObject<MailboxKeyData>>,
    opener: MailboxKey,
    tasks: Tasks,
  ) {
    this.#mailbox = mailbox;
    this.key = key;
    this.#opener = opener;
    this.#tasks = tasks;
  }

  get mailbox(): Link<EncodedObject<MailboxData>> {
    return this.#mailbox.link;
  }

  async receive(ciphertext: Uint8Array): Promise<Delivery> {
    return this.#keep(await this.#opener.open(ciphertext));
  }

  /**
   * why: what does not open, and a bundle that the store refuses, are done with and leave no
   * record, rather than wait for the blobs a bundle leaves out to reach the store.
   */
  async collect(pickup: Pickup, signal?: AbortSignal): Promise<Delivery[]> {
    if (pickup.mailbox !== this.mailbox)
      throw new Error(`a pickup of ${pickup.mailbox} is not collected at ${this.mailbox}`);
    const deliveries: Delivery[] = [];
    for await (const arrival of pickup.arrivals(signal)) {
      const delivery = await this.#tryReceive(arrival.ciphertext);
      if (delivery !== undefined) deliveries.push(delivery);
      await arrival.drop();
    }
    return deliveries;
  }

  async #tryReceive(ciphertext: Uint8Array): Promise<Delivery | undefined> {
    let bundle: Bundle;
    try {
      bundle = await this.#opener.open(ciphertext);
    } catch {
      return undefined;
    }
    try {
      return await this.#keep(bundle);
    } catch (error) {
      if (error instanceof RefusedBatch) return undefined;
      throw error;
    }
  }

  #keep(bundle: Bundle): Promise<Delivery> {
    return this.#tasks.run(receiveAt, { mailbox: this.#mailbox, bundle });
  }
}
