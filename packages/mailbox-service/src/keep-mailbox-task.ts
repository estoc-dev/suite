import type { MailboxData } from "@estoc/mailbox";
import { blobsOf, type DataObject } from "@estoc/object";
import type { Task, TaskOutcome } from "@estoc/task";

export class KeepMailboxTask implements Task<void> {
  readonly #mailbox: DataObject<MailboxData>;

  constructor(mailbox: DataObject<MailboxData>) {
    this.#mailbox = mailbox;
  }

  async outcomeAt(): Promise<TaskOutcome<void>> {
    return { output: undefined, batch: { roots: [this.#mailbox.link], blobs: blobsOf(this.#mailbox) } };
  }
}
