import type { MailboxData } from "@estoc/mailbox";
import { blobsOf, type TypedObject } from "@estoc/object";
import type { Task, TaskOutcome } from "@estoc/task";

export class KeepMailboxTask implements Task<void> {
  readonly #mailbox: TypedObject<MailboxData>;

  constructor(mailbox: TypedObject<MailboxData>) {
    this.#mailbox = mailbox;
  }

  async outcomeAt(): Promise<TaskOutcome<void>> {
    return { output: undefined, batch: { roots: [this.#mailbox.link], blobs: blobsOf(this.#mailbox) } };
  }
}
