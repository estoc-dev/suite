import { blobsOf, type DataObject } from "@estoc/object";
import { joinedBatch } from "@estoc/store";
import { type Reading, type Task, type TaskOutcome, writtenObjectsOf } from "@estoc/task";
import type { mailboxKeySchema, mailboxSchema } from "./schema.ts";

export class RecordMailboxKeyTask implements Task<void> {
  readonly #key: DataObject<typeof mailboxKeySchema>;
  readonly #mailbox: DataObject<typeof mailboxSchema>;
  readonly #parts: readonly DataObject[];

  constructor(
    key: DataObject<typeof mailboxKeySchema>,
    mailbox: DataObject<typeof mailboxSchema>,
    parts: readonly DataObject[],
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
