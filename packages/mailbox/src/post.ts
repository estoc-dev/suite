import type { Bundle } from "@estoc/bundle";
import { AbsentLinkedBlob, Closure, DataObject, encodeObject, type Link, type TaggedObject } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import { type Clock, encodeInbound, type Reading, writtenObjectsOf } from "@estoc/task";
import { Delivery } from "./delivery.ts";
import { readMailboxKey } from "./held-mailbox-keys.ts";
import type { MailboxKey } from "./key.ts";
import { decodeTransport, type Mailbox, type Options, readMailbox, type Transport } from "./mailbox.ts";
import { mailboxKeySchema, mailboxSchema, outboundSchema } from "./schema.ts";

export class Post {
  readonly #transports: readonly Transport[];

  constructor({ transports }: Options) {
    this.#transports = transports;
  }

  /**
   * why: the closure of the mailbox is read here, before anything is sent, and the outbox keeps it. Left to the
   * commit of the Outbound, a mailbox whose closure can no longer be read would be sent to and leave no record.
   */
  async outbox(mailbox: DataObject<typeof mailboxSchema>): Promise<Outbox> {
    const { root } = await Closure.readFrom(mailbox);
    return new Outbox(await readMailbox(new DataObject(root, mailboxSchema), { transports: this.#transports }));
  }

  /**
   * - must: a transport that was opened for a public key, as at a carrier, is given together with the key it was
   *   opened for, as `Transport` has no method that says which key that is.
   * - must: commit the roots given, which record the Mailbox Key and that the mailbox was written at `at`.
   */
  openInbox(
    key: MailboxKey,
    transport: TaggedObject,
    at: UnixMilliseconds,
  ): { readonly inbox: Inbox; readonly roots: readonly TaggedObject[] } {
    const decodedTransport = decodeTransport(transport, this.#transports);
    if (decodedTransport.transport === undefined) throw new Error(`no transport takes ${decodedTransport.type}`);
    const mailbox = encodeObject(mailboxSchema, {
      key: key.publicKey,
      transport: decodedTransport.object,
    });
    const object = encodeObject(mailboxKeySchema, {
      mailbox,
      secret: key.secret,
    });
    return { inbox: new Inbox(mailbox, object, key), roots: [object, ...writtenObjectsOf([mailbox], at)] };
  }

  async inbox(key: Link<DataObject<typeof mailboxKeySchema>>, reading: Reading): Promise<Inbox> {
    const { mailbox, opener } = await readMailboxKey(key, reading);
    return new Inbox(mailbox, new DataObject(await reading.readObject(key), mailboxKeySchema), opener);
  }
}

export class Outbox {
  readonly #mailbox: Mailbox;

  constructor(mailbox: Mailbox) {
    this.#mailbox = mailbox;
  }

  get mailbox(): Link<DataObject<typeof mailboxSchema>> {
    return this.#mailbox.link;
  }

  /**
   * - must: commit the object of the delivery given, as the outbox records nothing itself.
   * - why: the clock is given and not a time, as it is read once the mailbox has taken the bundle, so the Outbound
   *   is of no earlier time than that.
   */
  async send(object: TaggedObject, clock: Clock): Promise<Delivery> {
    const closure = await Closure.readFrom(object);
    await this.#mailbox.send(closure);
    const mailbox = this.#mailbox.object;
    return new Delivery(encodeObject(outboundSchema, { bundle: closure.root, mailbox, at: clock() }), mailbox.link);
  }
}

export class Inbox {
  readonly mailbox: DataObject<typeof mailboxSchema>;
  readonly key: DataObject<typeof mailboxKeySchema>;
  readonly #opener: MailboxKey;

  constructor(mailbox: DataObject<typeof mailboxSchema>, key: DataObject<typeof mailboxKeySchema>, opener: MailboxKey) {
    this.mailbox = mailbox;
    this.key = key;
    this.#opener = opener;
  }

  /**
   * - must: commit the object of the delivery given to the store that `reading` is of, as the inbox records
   *   nothing itself.
   * - why: the mailbox that the Inbound links to is read of `reading` and not taken of the inbox, so the closure of
   *   the Inbound is read of the store it is committed to alone.
   * - why: the closure of the Inbound is read here, so a bundle that leaves out what `reading` does not give is
   *   answered with no delivery, and not with one whose commit fails.
   */
  async receive(ciphertext: Uint8Array, reading: Reading, at: UnixMilliseconds): Promise<Delivery | undefined> {
    let bundle: Bundle;
    try {
      bundle = await this.#opener.open(ciphertext);
    } catch {
      return undefined;
    }
    try {
      const mailbox = new DataObject(await reading.readObject(this.mailbox.link), mailboxSchema);
      const inbound = await encodeInbound(bundle, reading.scope, at, mailbox);
      await Closure.readFrom(inbound);
      return new Delivery(inbound, mailbox.link);
    } catch (error) {
      if (error instanceof AbsentLinkedBlob) return undefined;
      throw error;
    }
  }
}
