import { blobsOf, type DataObject, encodeObject, type Link, LinkValue, type TaggedObject } from "@estoc/object";
import type { Reading, Task, TaskOutcome } from "@estoc/task";
import type { Delivery } from "./post.ts";
import { type MailboxData, outboundSchema } from "./schema.ts";

export class RecordOutboundTask implements Task<Delivery> {
  readonly #bundle: Link<TaggedObject>;
  readonly #mailbox: Link<DataObject<MailboxData>>;

  constructor(bundle: Link<TaggedObject>, mailbox: Link<DataObject<MailboxData>>) {
    this.#bundle = bundle;
    this.#mailbox = mailbox;
  }

  async outcomeAt({ at }: Reading): Promise<TaskOutcome<Delivery>> {
    const [bundle, mailbox] = [this.#bundle, this.#mailbox];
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
}
