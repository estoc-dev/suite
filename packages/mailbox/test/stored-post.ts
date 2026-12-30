import type { DataObject, Link, TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { ActionHost } from "@estoc/task";
import { recordAt } from "../../task/test/hosts.ts";
import {
  type Delivery,
  type Inbox,
  type MailboxKey,
  type mailboxKeySchema,
  type mailboxSchema,
  type Options,
  Post,
  readInbox,
} from "../src/index.ts";

export { linksOf, receiveBundle, receiveObject } from "../../task/test/hosts.ts";

export const hostAt = (queryable: Queryable, at = 0): ActionHost => new ActionHost(queryable, () => at);

export interface StoredOutbox {
  readonly mailbox: Link<DataObject<typeof mailboxSchema>>;
  send(object: TaggedObject): Promise<Delivery>;
}

export interface StoredInbox {
  readonly mailbox: Link<DataObject<typeof mailboxSchema>>;
  readonly key: Link<DataObject<typeof mailboxKeySchema>>;
  receive(ciphertext: Uint8Array): Promise<Delivery | undefined>;
}

/** why: a post records nothing itself, so a test that reads what a store came to hold has a host commit for it. */
export class StoredPost {
  readonly #host: ActionHost;
  readonly #post: Post;

  constructor(host: ActionHost, options: Options) {
    this.#host = host;
    this.#post = new Post(options);
  }

  async outbox(mailbox: DataObject<typeof mailboxSchema>): Promise<StoredOutbox> {
    const outbox = await this.#post.outbox(mailbox);
    return {
      mailbox: outbox.mailbox,
      send: (object) =>
        recordAt(this.#host, async (_, clock) => {
          const delivery = await outbox.send(object, clock);
          return { output: delivery, roots: [delivery.object] };
        }),
    };
  }

  openInbox(key: MailboxKey, transport: TaggedObject): Promise<StoredInbox> {
    return recordAt(this.#host, async (_, clock) => {
      const { inbox, roots } = this.#post.openInbox(key, transport, clock());
      return { output: this.#storedInbox(inbox), roots };
    });
  }

  async inbox(key: Link<DataObject<typeof mailboxKeySchema>>): Promise<StoredInbox> {
    return this.#storedInbox(await readInbox(key, await this.#host.reading()));
  }

  #storedInbox(inbox: Inbox): StoredInbox {
    return {
      mailbox: inbox.mailbox.link,
      key: inbox.key.link,
      receive: (ciphertext) =>
        recordAt(this.#host, async (reading, clock) => {
          const delivery = await inbox.receive(ciphertext, reading, clock());
          return { output: delivery, roots: delivery === undefined ? [] : [delivery.object] };
        }),
    };
  }
}
