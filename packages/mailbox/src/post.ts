import type { Bundle } from "@estoc/bundle";
import { DataObject, encodeObject, type Link, Reference, type TaggedObject } from "@estoc/object";
import { secretSchema } from "@estoc/schema";
import { RefusedBatch } from "@estoc/store";
import type { Tasks } from "@estoc/task";
import type { Delivery } from "./delivery.ts";
import { readMailboxKey } from "./held-mailbox-keys.ts";
import { MailboxKey } from "./key.ts";
import { decodeTransport, type Mailbox, type Options, readMailbox, type Transport } from "./mailbox.ts";
import { ReceiveAtMailboxTask } from "./receive-at-mailbox-task.ts";
import { RecordMailboxKeyTask } from "./record-mailbox-key-task.ts";
import { RecordOutboundTask } from "./record-outbound-task.ts";
import { mailboxKeySchema, mailboxSchema } from "./schema.ts";

export class Post {
  readonly #tasks: Tasks;
  readonly #transports: readonly Transport[];

  constructor(tasks: Tasks, { transports }: Options) {
    this.#tasks = tasks;
    this.#transports = transports;
  }

  /**
   * why: the mailbox is read as the store receives it here, before anything is sent, and not left to the commit of
   * the Outbound. A mailbox whose closure the store cannot hold would otherwise be sent to and leave no record.
   */
  async outbox(mailbox: DataObject<typeof mailboxSchema>): Promise<Outbox> {
    const receivedMailbox = await (await this.#tasks.reading()).readReceivedObject(mailbox);
    return new Outbox(
      await readMailbox(new DataObject(receivedMailbox, mailboxSchema), { transports: this.#transports }),
      this.#tasks,
    );
  }

  async openInbox(makeTransport: (publicKey: Uint8Array) => TaggedObject | Promise<TaggedObject>): Promise<Inbox> {
    // why: the secret key is 32 bytes that the store keeps, as for a signer, rather than a key that Web Crypto
    // makes and holds, so the same key opens messages after a restart.
    const secretKey = crypto.getRandomValues(new Uint8Array(32));
    const key = await MailboxKey.fromSecretKey(secretKey);
    const decodedTransport = decodeTransport(await makeTransport(key.publicKey), this.#transports);
    if (decodedTransport.transport === undefined) throw new Error(`no transport takes ${decodedTransport.type}`);
    const transport = decodedTransport.object;
    const mailbox = encodeObject(mailboxSchema, {
      key: key.publicKey,
      transport: Reference.fromBlob(transport),
    });
    const secret = encodeObject(secretSchema, { bytes: secretKey });
    const object = encodeObject(mailboxKeySchema, {
      mailbox: Reference.fromBlob(mailbox),
      secret: Reference.fromBlob(secret),
    });
    await this.#tasks.run(new RecordMailboxKeyTask(object, mailbox));
    return this.#inbox(mailbox, object.link, key);
  }

  async inbox(key: Link<DataObject<typeof mailboxKeySchema>>): Promise<Inbox> {
    const { mailbox, opener } = await readMailboxKey(key, await this.#tasks.reading());
    return this.#inbox(mailbox, key, opener);
  }

  #inbox(
    mailbox: DataObject<typeof mailboxSchema>,
    key: Link<DataObject<typeof mailboxKeySchema>>,
    opener: MailboxKey,
  ) {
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

  get mailbox(): Link<DataObject<typeof mailboxSchema>> {
    return this.#mailbox.link;
  }

  async send(object: TaggedObject): Promise<Delivery> {
    await this.#mailbox.send(object);
    return this.#tasks.run(new RecordOutboundTask(object, this.#mailbox.object));
  }
}

export class Inbox {
  readonly key: Link<DataObject<typeof mailboxKeySchema>>;
  readonly #mailbox: DataObject<typeof mailboxSchema>;
  readonly #opener: MailboxKey;
  readonly #tasks: Tasks;

  constructor(
    mailbox: DataObject<typeof mailboxSchema>,
    key: Link<DataObject<typeof mailboxKeySchema>>,
    opener: MailboxKey,
    tasks: Tasks,
  ) {
    this.#mailbox = mailbox;
    this.key = key;
    this.#opener = opener;
    this.#tasks = tasks;
  }

  get mailbox(): Link<DataObject<typeof mailboxSchema>> {
    return this.#mailbox.link;
  }

  async receive(ciphertext: Uint8Array): Promise<Delivery | undefined> {
    let bundle: Bundle;
    try {
      bundle = await this.#opener.open(ciphertext);
    } catch {
      return undefined;
    }
    try {
      return await this.#tasks.run(new ReceiveAtMailboxTask(this.#mailbox, bundle));
    } catch (error) {
      if (error instanceof RefusedBatch) return undefined;
      throw error;
    }
  }
}
