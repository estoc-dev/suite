import { DataObject, encodeObject, type Link, type TaggedObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { ActionHost, type InboundObject } from "@estoc/task";
import { recordAt } from "../../task/test/hosts.ts";
import {
  dispatchSchema,
  type Inbox,
  type MailboxKey,
  type mailboxKeySchema,
  type mailboxSchema,
  type Options,
  outboundSchema,
  Post,
  readInbox,
  send,
} from "../src/index.ts";

export { linksOf, receiveBundle, receiveObject } from "../../task/test/hosts.ts";

export const hostAt = (queryable: Queryable, at = 0): ActionHost => new ActionHost(queryable, () => at);

export interface StoredInbox {
  readonly mailbox: Link<DataObject<typeof mailboxSchema>>;
  readonly key: Link<DataObject<typeof mailboxKeySchema>>;
  receive(ciphertext: Uint8Array): Promise<InboundObject | undefined>;
}

/** why: a post records nothing itself, so a test that reads what a store came to hold has a host commit for it. */
export class StoredPost {
  readonly #host: ActionHost;
  readonly #post: Post;

  constructor(host: ActionHost, options: Options) {
    this.#host = host;
    this.#post = new Post(options);
  }

  /** why: the Dispatch is read of the store, as what delivers the Dispatches of a store reads each there. */
  async dispatch(
    object: TaggedObject,
    mailbox: DataObject<typeof mailboxSchema>,
    after?: DataObject<typeof dispatchSchema>,
  ): Promise<DataObject<typeof dispatchSchema>> {
    const request = { root: object, mailbox, ...(after === undefined ? {} : { after }) };
    const { result } = await this.#host.perform(send, encodeObject(send.requestSchema, request));
    return new DataObject(await (await this.#host.reading()).readObject(result.data.dispatch.link), dispatchSchema);
  }

  deliver(dispatch: DataObject<typeof dispatchSchema>): ReturnType<Post["deliver"]> {
    return recordAt(this.#host, async () => {
      const outcome = await this.#post.deliver(dispatch);
      return { output: outcome, roots: [outcome] };
    });
  }

  async send(
    object: TaggedObject,
    mailbox: DataObject<typeof mailboxSchema>,
    after?: DataObject<typeof dispatchSchema>,
  ): Promise<DataObject<typeof dispatchSchema>> {
    const dispatch = await this.dispatch(object, mailbox, after);
    const outcome = await this.deliver(dispatch);
    if (outcome.type !== outboundSchema.link) throw new Error(`${object.link} was not delivered to ${mailbox.link}`);
    return dispatch;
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
          const inbound = await inbox.receive(ciphertext, reading, clock());
          return { output: inbound, roots: inbound === undefined ? [] : [inbound] };
        }),
    };
  }
}
