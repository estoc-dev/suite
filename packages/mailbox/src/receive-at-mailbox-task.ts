import type { Bundle } from "@estoc/bundle";
import { DataObject, type Link } from "@estoc/object";
import { type Reading, ReceiveBundleTask, type Task, type TaskOutcome } from "@estoc/task";
import { Delivery } from "./delivery.ts";
import { mailboxSchema } from "./schema.ts";

export class ReceiveAtMailboxTask implements Task<Delivery> {
  readonly #mailbox: Link<DataObject<typeof mailboxSchema>>;
  readonly #bundle: Bundle;

  constructor(mailbox: Link<DataObject<typeof mailboxSchema>>, bundle: Bundle) {
    this.#mailbox = mailbox;
    this.#bundle = bundle;
  }

  // why: the mailbox is read of the store that the Inbound is written to, so the Inbound is read of no other.
  async outcomeAt(reading: Reading): Promise<TaskOutcome<Delivery>> {
    const mailbox = new DataObject(await reading.readObject(this.#mailbox), mailboxSchema);
    const { output: inbound, batch } = await new ReceiveBundleTask(this.#bundle, mailbox).outcomeAt(reading);
    return { output: new Delivery(inbound, mailbox.link), batch };
  }
}
