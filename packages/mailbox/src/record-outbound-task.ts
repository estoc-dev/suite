import { type DataObject, encodeObject, type Link, LinkValue, type TaggedObject } from "@estoc/object";
import type { Reading, Task, TaskOutcome } from "@estoc/task";
import { Delivery } from "./delivery.ts";
import { type mailboxSchema, outboundSchema } from "./schema.ts";

export class RecordOutboundTask implements Task<Delivery> {
  readonly #bundle: Link<TaggedObject>;
  readonly #mailbox: Link<DataObject<typeof mailboxSchema>>;

  constructor(bundle: Link<TaggedObject>, mailbox: Link<DataObject<typeof mailboxSchema>>) {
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
    const delivery = new Delivery(outbound, mailbox);
    return {
      output: delivery,
      batch: { statements: [delivery.link], blobs: delivery.blobs },
    };
  }
}
