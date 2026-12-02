import type { Bundle } from "@estoc/bundle";
import type { EncodedObject } from "@estoc/object";
import { type Reading, ReceiveBundleTask, type Task, type TaskOutcome } from "@estoc/store";
import type { Delivery } from "./post.ts";
import type { MailboxData } from "./schema.ts";

export class ReceiveAtMailboxTask implements Task<Delivery> {
  readonly #mailbox: EncodedObject<MailboxData>;
  readonly #bundle: Bundle;

  constructor(mailbox: EncodedObject<MailboxData>, bundle: Bundle) {
    this.#mailbox = mailbox;
    this.#bundle = bundle;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<Delivery>> {
    const [mailbox, bundle] = [this.#mailbox, this.#bundle];
    const { output: inbound, batch } = await new ReceiveBundleTask(bundle, mailbox).outcomeAt(reading);
    return {
      output: { direction: "inbound", bundle: bundle.link, mailbox: mailbox.link, at: reading.at, link: inbound.link },
      batch,
    };
  }
}
