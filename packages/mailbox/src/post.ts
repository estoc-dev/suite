import type { Bundle } from "@estoc/bundle";
import type { Actor } from "@estoc/identity";
import { type Bytes, blobsOf, type EncodedObject, encodeObject, type Link, LinkValue, readObject } from "@estoc/object";
import { secretSchema } from "@estoc/schema";
import { Intake, RefusedBatch, type Store, Task, writtenObjectsOf } from "@estoc/store";
import { Correspondence } from "./correspondence.ts";
import { heldMailboxKeys } from "./held-mailbox-keys.ts";
import { MailboxKey } from "./key.ts";
import { decodeTransport, type Mailbox, mailboxAt, type Options, type Transport } from "./mailbox.ts";
import type { Pickup } from "./pickup.ts";
import { type MailboxData, type MailboxKeyData, mailboxKeySchema, mailboxSchema, outboundSchema } from "./schema.ts";

export interface PostOptions extends Options {
  readonly clock?: () => number;
}

export interface Delivery {
  readonly direction: "inbound" | "outbound";
  readonly bundle: Link<never>;
  readonly mailbox: Link<EncodedObject<MailboxData>>;
  readonly at: number;
  readonly link: Link<EncodedObject>;
}

type TransportBytes = { readonly bytes: Bytes<EncodedObject> };

export class Post {
  readonly #store: Store;
  readonly #transports: readonly Transport[];
  readonly #clock: () => number;

  constructor(store: Store, { transports, clock = Date.now }: PostOptions) {
    this.#store = store;
    this.#transports = transports;
    this.#clock = clock;
  }

  correspondenceAs(actor: Actor): Correspondence {
    return new Correspondence(this.#store, this, actor, this.#clock);
  }

  async outbox(mailbox: Link<EncodedObject<MailboxData>>): Promise<Outbox> {
    const boundMailbox = await mailboxAt(mailbox, this.#store, { transports: this.#transports });
    return new Outbox(boundMailbox, this.#store, this.#clock);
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
    const { at } = await Task.begin(this.#store, this.#clock);
    // The key is recorded first, so that a recorded mailbox has its key recorded wherever the
    // writes are cut short.
    await this.#store.record({
      statements: [object.link],
      blobs: [object, secret, mailbox, transport].flatMap((each) => blobsOf(each)),
    });
    await this.#store.record(writtenObjectsOf([mailbox.link], at));
    return this.#inbox(mailbox, object.link, key);
  }

  async inbox(key: Link<EncodedObject<MailboxKeyData>>): Promise<Inbox> {
    const keys = heldMailboxKeys.rowsWhere("key", new LinkValue(key)).boundTo(await this.#store.snapshot());
    for await (const { data } of keys) {
      const mailbox = await readObject(this.#store, data.mailbox.link, mailboxSchema);
      const secret = await readObject(this.#store, data.secret.link, secretSchema);
      const opener = await MailboxKey.fromSecretKey(secret.data.bytes);
      if (!opener.hasPublicKey(mailbox.data.key))
        throw new Error(`${mailbox.link} names another key than ${key} holds`);
      return this.#inbox(mailbox, key, opener);
    }
    throw new Error(`${key} is not a Mailbox Key among the records of the store`);
  }

  #inbox(mailbox: EncodedObject<MailboxData>, key: Link<EncodedObject<MailboxKeyData>>, opener: MailboxKey) {
    return new Inbox(mailbox, key, opener, this.#store, this.#clock);
  }
}

export class Outbox {
  readonly #mailbox: Mailbox;
  readonly #store: Store;
  readonly #clock: () => number;

  constructor(mailbox: Mailbox, store: Store, clock: () => number) {
    this.#mailbox = mailbox;
    this.#store = store;
    this.#clock = clock;
  }

  get mailbox(): Link<EncodedObject<MailboxData>> {
    return this.#mailbox.link;
  }

  async send(root: Link<unknown>): Promise<Delivery> {
    await this.#mailbox.send(root, (await this.#store.closure(root)).values());
    const { mailbox } = this;
    const bundle = root as Link<never>;
    const { at } = await Task.begin(this.#store, this.#clock);
    const outbound = encodeObject(outboundSchema, {
      bundle: new LinkValue(bundle),
      mailbox: new LinkValue(mailbox),
      at,
    });
    await this.#store.record({ statements: [outbound.link], blobs: blobsOf(outbound) });
    return { direction: "outbound", bundle, mailbox, at, link: outbound.link };
  }
}

export class Inbox {
  readonly key: Link<EncodedObject<MailboxKeyData>>;
  readonly #mailbox: EncodedObject<MailboxData>;
  readonly #opener: MailboxKey;
  readonly #store: Store;
  readonly #clock: () => number;

  constructor(
    mailbox: EncodedObject<MailboxData>,
    key: Link<EncodedObject<MailboxKeyData>>,
    opener: MailboxKey,
    store: Store,
    clock: () => number,
  ) {
    this.#mailbox = mailbox;
    this.key = key;
    this.#opener = opener;
    this.#store = store;
    this.#clock = clock;
  }

  get mailbox(): Link<EncodedObject<MailboxData>> {
    return this.#mailbox.link;
  }

  async receive(ciphertext: Uint8Array): Promise<Delivery> {
    return this.#keep(await this.#opener.open(ciphertext));
  }

  /**
   * What does not open, and a bundle that the store refuses, are done with and leave no record,
   * rather than wait for the blobs a bundle leaves out to reach the store.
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

  async #keep(bundle: Bundle): Promise<Delivery> {
    const { at } = await Task.begin(this.#store, this.#clock);
    const { link } = await new Intake(this.#store).receive(bundle, at, this.#mailbox);
    return { direction: "inbound", bundle: bundle.link, mailbox: this.mailbox, at, link };
  }
}
