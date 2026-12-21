import { type DataObject, encodeObject, Reference, type TaggedObject } from "@estoc/object";
import type { Reading, Task, TaskOutcome } from "@estoc/task";
import { Delivery } from "./delivery.ts";
import { type mailboxSchema, outboundSchema } from "./schema.ts";

export class RecordOutboundTask implements Task<Delivery> {
  readonly #bundle: TaggedObject;
  readonly #mailbox: DataObject<typeof mailboxSchema>;

  constructor(bundle: TaggedObject, mailbox: DataObject<typeof mailboxSchema>) {
    this.#bundle = bundle;
    this.#mailbox = mailbox;
  }

  async outcomeAt({ at }: Reading): Promise<TaskOutcome<Delivery>> {
    const [bundle, mailbox] = [this.#bundle, this.#mailbox];
    const outbound = encodeObject(outboundSchema, {
      bundle: Reference.fromBlob(bundle),
      mailbox: Reference.fromBlob(mailbox),
      at,
    });
    return { output: new Delivery(outbound, mailbox.link), batch: { statements: [outbound] } };
  }
}
