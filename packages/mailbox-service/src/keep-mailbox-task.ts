import type { MailboxData } from "@estoc/mailbox";
import { blobsOf, type EncodedObject } from "@estoc/object";
import type { Task, TaskOutcome } from "@estoc/store";

export class KeepMailboxTask implements Task<void> {
  readonly #mailbox: EncodedObject<MailboxData>;

  constructor(mailbox: EncodedObject<MailboxData>) {
    this.#mailbox = mailbox;
  }

  async outcomeAt(): Promise<TaskOutcome<void>> {
    return { output: undefined, batch: { roots: [this.#mailbox.link], blobs: blobsOf(this.#mailbox) } };
  }
}
