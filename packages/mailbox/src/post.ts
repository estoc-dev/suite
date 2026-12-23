import type { Bundle } from "@estoc/bundle";
import { Closure, DataObject, encodeObject, type Link, type Reader, Reference, type TaggedObject } from "@estoc/object";
import { RefusedBatch } from "@estoc/store";
import type { Tasks } from "@estoc/task";
import type { Delivery } from "./delivery.ts";
import { readMailboxKey } from "./held-mailbox-keys.ts";
import type { MailboxKey } from "./key.ts";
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
   * why: the closure of the mailbox is read here, before anything is sent, and the outbox keeps it. Left to the
   * commit of the Outbound, a mailbox whose closure the store cannot hold, or can no longer read, would be sent to
   * and leave no record.
   */
  async outbox(mailbox: DataObject<typeof mailboxSchema>): Promise<Outbox> {
    const reading = await this.#tasks.reading();
    await reading.readUnheldBlobs(mailbox);
    const { root } = await Closure.readFrom(mailbox, reading);
    return new Outbox(
      await readMailbox(new DataObject(root, mailboxSchema), { transports: this.#transports }),
      this.#tasks,
    );
  }

  /**
   * must: a transport that was opened for a public key, as at a carrier, is given together with the key it was opened
   * for, as `Transport` has no method that says which key that is.
   */
  async openInbox(key: MailboxKey, transport: TaggedObject): Promise<Inbox> {
    const decodedTransport = decodeTransport(transport, this.#transports);
    if (decodedTransport.transport === undefined) throw new Error(`no transport takes ${decodedTransport.type}`);
    const mailbox = encodeObject(mailboxSchema, {
      key: key.publicKey,
      transport: Reference.fromBlob(decodedTransport.object),
    });
    const object = encodeObject(mailboxKeySchema, {
      mailbox: Reference.fromBlob(mailbox),
      secret: Reference.fromBlob(key.secret),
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

  /** why: the closure is read once, so that what is recorded is what was sent, whatever `scope` it was read with. */
  async send(object: TaggedObject, scope?: Reader): Promise<Delivery> {
    const closure = await Closure.readFrom(object, scope);
    await this.#mailbox.send(closure);
    return this.#tasks.run(new RecordOutboundTask(closure.root, this.#mailbox.object));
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
