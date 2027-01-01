import { Closure, DataObject, encodeObject, type Link, type TaggedObject } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import { type Clock, writtenObjectsOf } from "@estoc/task";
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
  ): {
    readonly mailbox: DataObject<typeof mailboxSchema>;
    readonly mailboxKey: DataObject<typeof mailboxKeySchema>;
    readonly roots: readonly TaggedObject[];
  } {
    const decodedTransport = decodeTransport(transport, this.#transports);
    if (decodedTransport.transport === undefined) throw new Error(`no transport takes ${decodedTransport.type}`);
    const mailbox = encodeObject(mailboxSchema, {
      key: key.publicKey,
      transport: decodedTransport.object,
    });
    const mailboxKey = encodeObject(mailboxKeySchema, {
      mailbox,
      secret: key.secret,
    });
    return { mailbox, mailboxKey, roots: [mailboxKey, ...writtenObjectsOf([mailbox], at)] };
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
   * - must: commit the Outbound given, as the outbox records nothing itself.
   * - why: the clock is given and not a time, as it is read once the mailbox has taken the bundle.
   */
  async send(object: TaggedObject, clock: Clock): Promise<DataObject<typeof outboundSchema>> {
    const closure = await Closure.readFrom(object);
    await this.#mailbox.send(closure);
    return encodeObject(outboundSchema, { bundle: closure.root, mailbox: this.#mailbox.object, at: clock() });
  }
}
