import type { Bundle } from "@estoc/bundle";
import type { DataObject } from "@estoc/object";
import { type Reading, ReceiveBundleTask, type Task, type TaskOutcome } from "@estoc/task";
import { Delivery } from "./delivery.ts";
import type { mailboxSchema } from "./schema.ts";

export class ReceiveAtMailboxTask implements Task<Delivery> {
  readonly #mailbox: DataObject<typeof mailboxSchema>;
  readonly #bundle: Bundle;

  constructor(mailbox: DataObject<typeof mailboxSchema>, bundle: Bundle) {
    this.#mailbox = mailbox;
    this.#bundle = bundle;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<Delivery>> {
    const [mailbox, bundle] = [this.#mailbox, this.#bundle];
    const { output: inbound, batch } = await new ReceiveBundleTask(bundle.rootOver(reading), mailbox).outcomeAt(
      reading,
    );
    return { output: new Delivery(inbound, mailbox.link), batch };
  }
}
