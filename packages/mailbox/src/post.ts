import type { Bundle } from "@estoc/bundle";
import { AbsentLinkedBlob, Closure, DataObject, encodeObject, type Link, type TaggedObject } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import { encodeInbound, type InboundObject, type Reading, writtenObjectsOf } from "@estoc/task";
import { readMailboxKey } from "./held-mailbox-keys.ts";
import type { MailboxKey } from "./key.ts";
import { decodeTransport, type Options, readMailbox, type Transport, UndeliveredMessage } from "./mailbox.ts";
import {
  type dispatchSchema,
  mailboxKeySchema,
  mailboxSchema,
  outboundSchema,
  undeliveredDispatchSchema,
} from "./schema.ts";

export class Post {
  readonly #transports: readonly Transport[];

  constructor({ transports }: Options) {
    this.#transports = transports;
  }

  /**
   * - must: commit the object given, as the post records nothing itself.
   * - why: an `UndeliveredMessage` is given as an Undelivered Dispatch and not thrown, as it ends the Dispatch as
   *   much as an Outbound does.
   */
  async deliver(
    dispatch: DataObject<typeof dispatchSchema>,
  ): Promise<DataObject<typeof outboundSchema> | DataObject<typeof undeliveredDispatchSchema>> {
    const { bundle, mailbox } = dispatch.data;
    const closure = await Closure.readFrom(await dispatch.readLinkedObject(bundle.link));
    const destination = new DataObject(await dispatch.readLinkedObject(mailbox.link), mailboxSchema);
    try {
      await (await readMailbox(destination, { transports: this.#transports })).send(closure);
    } catch (error) {
      if (!(error instanceof UndeliveredMessage)) throw error;
      return encodeObject(undeliveredDispatchSchema, { dispatch, kind: error.kind });
    }
    return encodeObject(outboundSchema, { dispatch });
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
}

export async function readInbox(key: Link<DataObject<typeof mailboxKeySchema>>, reading: Reading): Promise<Inbox> {
  const { mailbox, opener } = await readMailboxKey(key, reading);
  return new Inbox(mailbox, new DataObject(await reading.readObject(key), mailboxKeySchema), opener);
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
   * - must: commit the Inbound given to the store that `reading` is of, as the inbox records nothing itself.
   * - why: the mailbox that the Inbound links to is read of `reading` and not taken of the inbox, so the closure of
   *   the Inbound is read of the store it is committed to alone.
   */
  async receive(ciphertext: Uint8Array, reading: Reading, at: UnixMilliseconds): Promise<InboundObject | undefined> {
    let bundle: Bundle;
    try {
      bundle = await this.#opener.open(ciphertext);
    } catch {
      return undefined;
    }
    try {
      const mailbox = new DataObject(await reading.readObject(this.mailbox.link), mailboxSchema);
      return await encodeInbound(bundle, reading.scope, at, mailbox);
    } catch (error) {
      if (error instanceof AbsentLinkedBlob) return undefined;
      throw error;
    }
  }
}
