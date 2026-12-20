import type { DataObject } from "@estoc/object";
import { joinedBatch } from "@estoc/store";
import { type Reading, type Task, type TaskOutcome, writtenObjectsOf } from "@estoc/task";
import type { mailboxKeySchema, mailboxSchema } from "./schema.ts";

export class RecordMailboxKeyTask implements Task<void> {
  readonly #key: DataObject<typeof mailboxKeySchema>;
  readonly #mailbox: DataObject<typeof mailboxSchema>;

  constructor(key: DataObject<typeof mailboxKeySchema>, mailbox: DataObject<typeof mailboxSchema>) {
    this.#key = key;
    this.#mailbox = mailbox;
  }

  async outcomeAt({ at }: Reading): Promise<TaskOutcome<void>> {
    return {
      output: undefined,
      batch: joinedBatch({ statements: [this.#key] }, writtenObjectsOf([this.#mailbox], at)),
    };
  }
}
