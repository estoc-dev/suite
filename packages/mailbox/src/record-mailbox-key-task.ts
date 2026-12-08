import { blobsOf, type EncodedObject } from "@estoc/object";
import { joinedBatch } from "@estoc/store";
import { type Reading, type Task, type TaskOutcome, writtenObjectsOf } from "@estoc/task";
import type { MailboxData, MailboxKeyData } from "./schema.ts";

export class RecordMailboxKeyTask implements Task<void> {
  readonly #key: EncodedObject<MailboxKeyData>;
  readonly #mailbox: EncodedObject<MailboxData>;
  readonly #parts: readonly EncodedObject[];

  constructor(
    key: EncodedObject<MailboxKeyData>,
    mailbox: EncodedObject<MailboxData>,
    parts: readonly EncodedObject[],
  ) {
    this.#key = key;
    this.#mailbox = mailbox;
    this.#parts = parts;
  }

  async outcomeAt({ at }: Reading): Promise<TaskOutcome<void>> {
    const objects = [this.#key, this.#mailbox, ...this.#parts];
    return {
      output: undefined,
      batch: joinedBatch(
        { statements: [this.#key.link], blobs: objects.flatMap((each) => blobsOf(each)) },
        writtenObjectsOf([this.#mailbox.link], at),
      ),
    };
  }
}
