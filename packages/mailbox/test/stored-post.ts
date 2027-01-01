import { type DataObject, encodeObject, type Link, type TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { ActionHost } from "@estoc/task";
import { recordAt } from "../../task/test/hosts.ts";
import {
  type MailboxKey,
  type mailboxSchema,
  type Options,
  type outboundSchema,
  Post,
  receiveCiphertext,
} from "../src/index.ts";

export { linksOf, receiveBundle, receiveObject } from "../../task/test/hosts.ts";

export const hostAt = (queryable: Queryable, at = 0): ActionHost => new ActionHost(queryable, () => at);

export interface StoredOutbox {
  readonly mailbox: Link<DataObject<typeof mailboxSchema>>;
  send(object: TaggedObject): Promise<DataObject<typeof outboundSchema>>;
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
          const outbound = await outbox.send(object, clock);
          return { output: outbound, roots: [outbound] };
        }),
    };
  }

  openInbox(key: MailboxKey, transport: TaggedObject) {
    return recordAt(this.#host, async (_, clock) => {
      const { mailbox, mailboxKey, roots } = this.#post.openInbox(key, transport, clock());
      return { output: { mailbox, mailboxKey }, roots };
    });
  }
}

export async function receiveAt(host: ActionHost, mailbox: DataObject<typeof mailboxSchema>, ciphertext: Uint8Array) {
  const request = encodeObject(receiveCiphertext.requestSchema, { mailbox, ciphertext });
  return (await host.perform(receiveCiphertext, request)).result.data;
}
